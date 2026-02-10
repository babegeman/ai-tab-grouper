// Background service worker for AI Tab Grouper extension

const CLAUDE_API_URL = 'https://api.anthropic.com/v1/messages';

// Global state for processing control
let processingController = null;

// Get API key from storage
async function getApiKey() {
  try {
    // Try secure storage first, fallback to local storage
    try {
      const result = await chrome.storage.secure.get(['claudeApiKey']);
      return result.claudeApiKey;
    } catch (error) {
      const result = await chrome.storage.local.get(['claudeApiKey']);
      return result.claudeApiKey;
    }
  } catch (error) {
    throw new Error('Failed to get API key from storage');
  }
}

// Store grouping session data
async function getGroupingSession() {
  try {
    const result = await chrome.storage.session.get(['groupingSession']);
    return result.groupingSession || { groupedTabs: new Set(), existingGroups: [] };
  } catch (error) {
    return { groupedTabs: new Set(), existingGroups: [] };
  }
}

async function saveGroupingSession(session) {
  try {
    // Convert Set to Array for storage
    const sessionToStore = {
      groupedTabs: Array.from(session.groupedTabs),
      existingGroups: session.existingGroups
    };
    await chrome.storage.session.set({ groupingSession: sessionToStore });
  } catch (error) {
    console.error('Failed to save grouping session:', error);
  }
}

// Get existing tab groups
async function getExistingGroups() {
  try {
    const groups = await chrome.tabGroups.query({});
    return groups.map(group => ({
      id: group.id,
      title: group.title,
      color: group.color
    }));
  } catch (error) {
    console.error('Error getting existing groups:', error);
    return [];
  }
}


// Function to extract additional context from tab content (lightweight scraping)
async function extractTabContext(tab) {
  try {
    // Skip non-HTTPS tabs and potentially problematic URLs
    if (!tab.url.startsWith('https://') ||
        tab.url.includes('chrome://') ||
        tab.url.includes('chrome-extension://')) {
      return { metaDescription: '', textContent: '' };
    }

    // Add timeout to prevent hanging (slightly longer for more thorough scraping)
    const timeoutPromise = new Promise((_, reject) => {
      setTimeout(() => reject(new Error('Timeout')), 3000); // 3 second timeout
    });

    const scriptPromise = chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        try {
          // Strategy 1: Try multiple meta tag sources
          let metaDesc = document.querySelector('meta[name="description"]')?.content ||
                        document.querySelector('meta[property="og:description"]')?.content ||
                        document.querySelector('meta[name="twitter:description"]')?.content ||
                        document.querySelector('meta[property="description"]')?.content;

          // Strategy 2: If no meta description, try to extract meaningful content
          let contentText = '';
          if (!metaDesc || metaDesc.length < 20) {
            // Try structured content first
            const selectors = [
              'article p:first-of-type', // Article lead paragraph
              '.description', // Common description class
              '.summary', // Summary sections
              '.intro', // Intro sections
              '[data-testid="description"]', // React/test ID descriptions
              'h1 + p', // Paragraph right after main heading
              'main p:first-of-type', // First paragraph in main content
              '.content p:first-of-type', // First paragraph in content area
              'p:first-of-type' // Fallback to any first paragraph
            ];

            for (const selector of selectors) {
              const element = document.querySelector(selector);
              if (element && element.textContent.trim().length > 20) {
                contentText = element.textContent.trim().substring(0, 200);
                break;
              }
            }

            // Strategy 3: If still no content, get page heading context
            if (!contentText) {
              const headings = document.querySelectorAll('h1, h2, h3');
              const headingTexts = Array.from(headings)
                .slice(0, 3) // First 3 headings
                .map(h => h.textContent.trim())
                .filter(t => t.length > 0 && t.length < 100)
                .join(' | ');

              if (headingTexts) {
                contentText = headingTexts.substring(0, 150);
              }
            }

            // Use content as meta description if we found something good
            if (contentText && contentText.length > (metaDesc?.length || 0)) {
              metaDesc = contentText;
            }
          }

          // Strategy 4: Enhanced fallback using page title and URL context
          if (!metaDesc || metaDesc.length < 10) {
            const title = document.title || '';
            const hostname = window.location.hostname.replace('www.', '');

            // Try to extract meaningful info from URL path
            const path = window.location.pathname;
            const pathParts = path.split('/').filter(p => p && !p.match(/^\d+$/) && p.length > 2);

            metaDesc = [title, hostname, ...pathParts.slice(0, 2)].filter(Boolean).join(' - ');
          }

          return {
            metaDescription: metaDesc?.substring(0, 200) || '',
            textContent: contentText?.substring(0, 100) || ''
          };
        } catch (e) {
          // Enhanced fallback - at least get title and hostname
          try {
            const title = document.title || '';
            const hostname = window.location.hostname.replace('www.', '');
            return {
              metaDescription: title ? `${title} - ${hostname}` : hostname,
              textContent: ''
            };
          } catch (e2) {
            return { metaDescription: '', textContent: '' };
          }
        }
      }
    });

    const results = await Promise.race([scriptPromise, timeoutPromise]);

    if (results && results[0] && results[0].result) {
      return results[0].result;
    }
  } catch (error) {
    // Silent fail - not all tabs can be scripted
    console.log(`Could not extract context from ${tab.url}: ${error.message}`);
  }

  return { metaDescription: '', textContent: '' };
}

// Function to get all open tabs
async function getAllTabs() {
  try {
    const tabs = await chrome.tabs.query({});
    // Filter out chrome:// and extension pages
    return tabs.filter(tab =>
      tab.url &&
      !tab.url.startsWith('chrome://') &&
      !tab.url.startsWith('chrome-extension://') &&
      !tab.url.startsWith('moz-extension://') &&
      tab.title &&
      tab.title.trim() !== ''
    );
  } catch (error) {
    console.error('Error getting tabs:', error);
    throw new Error('Failed to access browser tabs. Please check extension permissions.');
  }
}

// Function to manage grouping state
async function saveGroupingState(state) {
  try {
    await chrome.storage.local.set({ groupingState: state });
  } catch (error) {
    console.error('Failed to save grouping state:', error);
  }
}

async function getGroupingState() {
  try {
    const result = await chrome.storage.local.get(['groupingState']);
    return result.groupingState || null;
  } catch (error) {
    console.error('Failed to get grouping state:', error);
    return null;
  }
}

async function clearGroupingState() {
  try {
    await chrome.storage.local.remove(['groupingState']);
  } catch (error) {
    console.error('Failed to clear grouping state:', error);
  }
}

// Function to send progress updates to popup and save state
async function sendProgressUpdate(message, data = {}) {
  const progressData = {
    type: 'progress',
    message: message,
    timestamp: Date.now(),
    ...data
  };

  // Send to popup if open
  chrome.runtime.sendMessage(progressData).catch(() => {
    // Ignore errors if popup is closed
  });

  // Save to storage for persistence
  const currentState = await getGroupingState() || { diagnostics: [] };
  currentState.diagnostics = currentState.diagnostics || [];
  currentState.diagnostics.push({
    message: message,
    phase: data.phase || 'default',
    timestamp: Date.now(),
    ...data
  });

  // Keep only last 50 diagnostics to prevent storage bloat
  if (currentState.diagnostics.length > 50) {
    currentState.diagnostics = currentState.diagnostics.slice(-50);
  }

  await saveGroupingState(currentState);
}

// Function to get content summary for a single tab
async function getTabSummary(tab) {
  const apiKey = await getApiKey();

  // Extract basic context
  const context = await extractTabContext(tab);

  // Build context string
  let contextStr = `Title: ${tab.title}\nURL: ${tab.url}`;
  if (context.metaDescription) {
    contextStr += `\nDescription: ${context.metaDescription}`;
  }
  if (context.textContent) {
    contextStr += `\nContent: ${context.textContent}`;
  }

  try {
    // Check if processing was stopped
    if (processingController && processingController.signal.aborted) {
      throw new Error('Processing stopped by user');
    }

    // Add timeout to prevent hanging on API calls
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000); // 10 second timeout

    // Listen for global stop signal
    if (processingController) {
      processingController.signal.addEventListener('abort', () => controller.abort());
    }

    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      },
      body: JSON.stringify({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 150,
        messages: [{
          role: 'user',
          content: `Briefly describe this page in 25-50 words:\nTitle: ${tab.title}\nURL: ${tab.url}${context.metaDescription ? `\nDescription: ${context.metaDescription}` : ''}`
        }]
      }),
      signal: controller.signal
    });

    clearTimeout(timeoutId);

    if (response.ok) {
      const data = await response.json();
      return data.content[0].text.trim();
    } else {
      console.warn(`Failed to get summary for ${tab.title}: ${response.status}`);
      return `${tab.title} (${new URL(tab.url).hostname})`;
    }
  } catch (error) {
    console.warn(`Error getting summary for ${tab.title}:`, error);
    return `${tab.title} (${new URL(tab.url).hostname})`;
  }
}

// Function to call Claude API for tab categorization
async function categorizeTabs(tabs, existingGroups = [], isIncremental = false) {
  const apiKey = await getApiKey();
  if (!apiKey) {
    throw new Error('No API key found. Please set your Claude API key in the extension options.');
  }

  // Step 1: Get summary for every single tab
  console.log(`Getting summaries for ${tabs.length} tabs...`);

  // Initialize grouping state
  await saveGroupingState({
    isActive: true,
    phase: 'analyzing',
    totalTabs: tabs.length,
    currentTab: 0,
    diagnostics: [],
    startTime: Date.now()
  });

  await sendProgressUpdate(`Analyzing ${tabs.length} tabs...`, {
    phase: 'starting',
    totalTabs: tabs.length,
    isActive: true
  });

  const tabsWithSummaries = [];
  const BATCH_SIZE = 10; // Process 10 summaries in parallel

  // Process tabs in batches
  for (let batchStart = 0; batchStart < tabs.length; batchStart += BATCH_SIZE) {
    // Check if processing was stopped before each batch
    if (processingController && processingController.signal.aborted) {
      throw new Error('Processing stopped by user');
    }

    const batchEnd = Math.min(batchStart + BATCH_SIZE, tabs.length);
    const batch = tabs.slice(batchStart, batchEnd);

    console.log(`Processing batch ${Math.floor(batchStart / BATCH_SIZE) + 1}: tabs ${batchStart + 1}-${batchEnd} of ${tabs.length}`);

    await sendProgressUpdate(`Analyzing batch ${Math.floor(batchStart / BATCH_SIZE) + 1} (${batchEnd - batchStart} tabs)...`, {
      phase: 'analyzing',
      current: batchEnd,
      total: tabs.length,
      batchSize: batch.length
    });

    // Process batch in parallel
    const batchPromises = batch.map(async (tab, index) => {
      try {
        const globalIndex = batchStart + index;
        const summary = await getTabSummary(tab);

        // Send individual progress update
        await sendProgressUpdate(`✓ ${tab.title}: ${summary}`, {
          phase: 'analyzed',
          current: globalIndex + 1,
          total: tabs.length,
          tabTitle: tab.title,
          summary: summary
        });

        return {
          id: tab.id,
          title: tab.title,
          url: tab.url,
          summary: summary
        };
      } catch (error) {
        console.warn(`Failed to get summary for ${tab.title}:`, error);
        return {
          id: tab.id,
          title: tab.title,
          url: tab.url,
          summary: `${tab.title} (${new URL(tab.url).hostname})`
        };
      }
    });

    // Wait for entire batch to complete
    const batchResults = await Promise.all(batchPromises);
    tabsWithSummaries.push(...batchResults);

    await sendProgressUpdate(`Completed batch ${Math.floor(batchStart / BATCH_SIZE) + 1} (${batchEnd} of ${tabs.length} tabs analyzed)`, {
      phase: 'batch-completed',
      current: batchEnd,
      total: tabs.length
    });
  }

  // Step 2: Single Claude call to group all tabs using summaries
  console.log('Grouping tabs based on summaries...');
  sendProgressUpdate('Creating groups based on analysis...', { phase: 'grouping' });

  let prompt;
  if (isIncremental && existingGroups.length > 0) {
    const existingGroupsList = existingGroups.map(g => `"${g.title}"`).join(', ');
    prompt = `I have ${tabs.length} tabs to group. Existing groups: ${existingGroupsList}

GROUPING RULES:
1. **Tool-based grouping first**: If multiple tabs are from the same tool/platform (GitHub, Jira, Claude, AWS, etc.), group them by tool name, but include documentation/tutorials related to that tool in the same group
2. **Topic-based grouping**: Group articles, tutorials, docs by subject matter
3. **Add to existing groups** when content matches
4. **Create new groups** only when needed
5. **"Other"** for miscellaneous tabs

Tabs to group:
${tabsWithSummaries.map(tab => `ID: ${tab.id} | Title: ${tab.title} | URL: ${tab.url} | Summary: ${tab.summary}`).join('\n')}

Existing groups: ${existingGroups.map(g => `- "${g.title}"`).join('\n')}

Please respond with JSON in this format:
{
  "groups": [
    {
      "name": "Group Name",
      "tabIds": [1, 2, 3],
      "isExisting": true/false
    }
  ]
}`;
  } else {
    prompt = `I have ${tabs.length} tabs to group into logical categories.

GROUPING RULES:
1. **Tool-based grouping first**: If multiple tabs are from the same tool/platform (GitHub, Jira, Claude, AWS, etc.), group them by tool name
2. **Topic-based grouping**: Group articles, tutorials, docs by subject matter
3. **Aim for 5-10 groups maximum**
4. **Minimum 2 tabs per group** (except "Other")
5. **Short, descriptive names**

Tabs to group:
${tabsWithSummaries.map(tab => `ID: ${tab.id} | Title: ${tab.title} | URL: ${tab.url} | Summary: ${tab.summary}`).join('\n')}

Please respond with JSON in this format:
{
  "groups": [
    {
      "name": "Group Name",
      "tabIds": [1, 2, 3],
      "isExisting": false
    }
  ]
}`;
  }

  try {
    // Check if processing was stopped before final grouping
    if (processingController && processingController.signal.aborted) {
      throw new Error('Processing stopped by user');
    }

    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-20250514',
        max_tokens: 3000,
        messages: [{
          role: 'user',
          content: prompt
        }]
      }),
      signal: processingController ? processingController.signal : undefined
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`API request failed: ${response.status} - ${errorText}`);
    }

    const data = await response.json();
    const content = data.content[0].text;

    // Extract JSON from response
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error('No valid JSON found in response');
    }

    const result = JSON.parse(jsonMatch[0]);

    // Update state to completed
    await saveGroupingState({
      isActive: false,
      phase: 'completed',
      groupCount: result.groups.length,
      completedAt: Date.now(),
      diagnostics: (await getGroupingState())?.diagnostics || []
    });

    await sendProgressUpdate(`✓ Created ${result.groups.length} groups successfully!`, {
      phase: 'completed',
      groupCount: result.groups.length,
      isActive: false
    });

    return result;
  } catch (error) {
    console.error('Error calling Claude API:', error);

    // Update state to error
    await saveGroupingState({
      isActive: false,
      phase: 'error',
      error: error.message,
      errorAt: Date.now(),
      diagnostics: (await getGroupingState())?.diagnostics || []
    });

    await sendProgressUpdate(`❌ Error: ${error.message}`, {
      phase: 'error',
      isActive: false
    });

    throw error;
  }
}

// Function to create tab groups with support for adding to existing groups
async function createTabGroups(grouping, existingGroups = []) {
  const colors = ['blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'];
  let colorIndex = 0;

  for (const group of grouping.groups) {
    if (group.tabIds.length === 0) continue;

    try {
      // Validate tab IDs exist
      const validTabIds = [];
      for (const tabId of group.tabIds) {
        try {
          await chrome.tabs.get(tabId);
          validTabIds.push(tabId);
        } catch (e) {
          console.warn(`Tab ${tabId} no longer exists, skipping`);
        }
      }

      if (validTabIds.length === 0) continue;

      if (group.isExisting) {
        // Try to add to existing group
        const existingGroup = existingGroups.find(eg => eg.title === group.name);
        if (existingGroup) {
          console.log(`Adding ${validTabIds.length} tabs to existing group: ${group.name}`);
          // Update the group with new tabs
          await chrome.tabs.group({ tabIds: validTabIds, groupId: existingGroup.id });
          continue;
        }
      }

      // Create new group
      console.log(`Creating new group: ${group.name} with ${validTabIds.length} tabs`);
      const groupId = await chrome.tabs.group({
        tabIds: validTabIds
      });

      // Update group properties
      await chrome.tabGroups.update(groupId, {
        title: group.name,
        color: colors[colorIndex % colors.length]
      });

      colorIndex++;
    } catch (error) {
      console.error(`Error processing group "${group.name}":`, error);
    }
  }
}

// Main function to group tabs
async function groupTabsWithAI(isIncremental = false) {
  try {
    console.log('Starting AI tab grouping...', isIncremental ? '(incremental)' : '(full)');

    // Create processing controller for cancellation
    processingController = new AbortController();

    // Get current grouping session
    const session = await getGroupingSession();
    const groupedTabsSet = new Set(session.groupedTabs || []);

    // Get all tabs
    const allTabs = await getAllTabs();
    console.log(`Found ${allTabs.length} total tabs`);

    let tabsToProcess;
    let existingGroups = [];

    if (isIncremental) {
      // Only process new tabs that haven't been grouped yet
      tabsToProcess = allTabs.filter(tab => !groupedTabsSet.has(tab.id));
      existingGroups = await getExistingGroups();
      console.log(`Found ${tabsToProcess.length} new tabs to process`);
      console.log(`Found ${existingGroups.length} existing groups:`, existingGroups.map(g => g.title));
    } else {
      // Process all tabs (full regroup)
      tabsToProcess = allTabs;
      console.log(`Processing all ${tabsToProcess.length} tabs`);
      // Clear the session for full regroup
      await chrome.storage.session.clear();
    }

    if (tabsToProcess.length === 0) {
      return { success: true, message: 'No new tabs to group', groups: 0 };
    }

    // Categorize tabs using Claude
    const grouping = await categorizeTabs(tabsToProcess, existingGroups, isIncremental);
    console.log('Grouping received:', grouping);

    // Create tab groups
    await createTabGroups(grouping, existingGroups);

    // Update session with newly processed tabs
    const newGroupedTabs = new Set([...groupedTabsSet, ...tabsToProcess.map(t => t.id)]);
    const updatedExistingGroups = await getExistingGroups();

    await saveGroupingSession({
      groupedTabs: newGroupedTabs,
      existingGroups: updatedExistingGroups
    });

    console.log('Tab grouping completed successfully');
    // Clean up processing controller
    processingController = null;
    return {
      success: true,
      groups: grouping.groups.length,
      newTabs: tabsToProcess.length,
      isIncremental
    };
  } catch (error) {
    console.error('Error in groupTabsWithAI:', error);
    // Clean up processing controller
    processingController = null;
    return { success: false, message: error.message };
  }
}

// Listen for messages from popup
chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
  if (request.action === 'groupTabs') {
    const isIncremental = request.incremental || false;
    groupTabsWithAI(isIncremental).then(result => {
      sendResponse(result);
    }).catch(error => {
      sendResponse({ success: false, message: error.message });
    });
    return true; // Keep message channel open for async response
  }

  if (request.action === 'stopProcessing') {
    if (processingController) {
      processingController.abort();
      processingController = null;
    }
    // Clear grouping state
    saveGroupingState({
      isActive: false,
      phase: 'stopped',
      stoppedAt: Date.now()
    });
    sendResponse({ success: true });
    return true;
  }
  if (request.action === 'clearSession') {
    chrome.storage.session.clear().then(() => {
      sendResponse({ success: true });
    }).catch(error => {
      sendResponse({ success: false, message: error.message });
    });
    return true;
  }
});

// Reset session when all tab groups are removed
chrome.tabGroups.onRemoved.addListener(async (_group) => {
  try {
    const remainingGroups = await chrome.tabGroups.query({});
    if (remainingGroups.length === 0) {
      // All groups removed, clear the session
      await chrome.storage.session.clear();
      console.log('All tab groups removed, cleared session');
    }
  } catch (error) {
    console.error('Error handling group removal:', error);
  }
});