// Popup script for AI Tab Grouper extension

document.addEventListener('DOMContentLoaded', function() {
  const groupButton = document.getElementById('groupButton');
  const fullGroupButton = document.getElementById('fullGroupButton');
  const stopButton = document.getElementById('stopButton');
  const stopButtonGroup = document.getElementById('stopButtonGroup');
  const settingsButton = document.getElementById('settingsButton');
  const statusDiv = document.getElementById('status');
  const diagnosticsDiv = document.getElementById('diagnostics');
  const diagnosticsList = document.getElementById('diagnosticsList');

  function showStatus(message, type) {
    statusDiv.className = `status ${type}`;
    statusDiv.style.display = 'block';

    if (type === 'loading') {
      statusDiv.innerHTML = `<span class="spinner"></span>${message}`;
    } else {
      statusDiv.textContent = message;
    }
  }

  function hideStatus() {
    statusDiv.style.display = 'none';
  }

  function showDiagnostics() {
    diagnosticsDiv.style.display = 'block';
    diagnosticsList.innerHTML = '';
  }

  function hideDiagnostics() {
    diagnosticsDiv.style.display = 'none';
  }

  function showStopButton() {
    stopButtonGroup.style.display = 'block';
    groupButton.style.display = 'none';
    fullGroupButton.style.display = 'none';
  }

  function hideStopButton() {
    stopButtonGroup.style.display = 'none';
    groupButton.style.display = 'block';
    fullGroupButton.style.display = 'block';
  }

  function addDiagnostic(message, phase = 'default') {
    const item = document.createElement('div');
    item.className = `diagnostic-item ${phase}`;
    item.textContent = message;
    diagnosticsList.appendChild(item);
    // Auto-scroll to bottom
    diagnosticsList.scrollTop = diagnosticsList.scrollHeight;
  }

  async function restoreGroupingState() {
    try {
      const result = await chrome.storage.local.get(['groupingState']);
      const state = result.groupingState;

      if (state && state.isActive) {
        // Restore UI state
        showStatus(state.statusMessage || 'Processing tabs...', 'loading');
        showDiagnostics();
        showStopButton();

        // Restore diagnostics history
        if (state.diagnostics && state.diagnostics.length > 0) {
          diagnosticsList.innerHTML = '';
          state.diagnostics.forEach(diagnostic => {
            addDiagnostic(diagnostic.message, diagnostic.phase);
          });
        }
      }
    } catch (error) {
      console.error('Error restoring grouping state:', error);
    }
  }

  async function clearGroupingState() {
    try {
      await chrome.storage.local.remove(['groupingState']);
    } catch (error) {
      console.error('Error clearing grouping state:', error);
    }
  }

  // Listen for progress messages from background script
  chrome.runtime.onMessage.addListener(async (message, sender, sendResponse) => {
    if (message.type === 'progress') {
      addDiagnostic(message.message, message.phase || 'default');

      // Check if processing is complete
      if (message.phase === 'completed' && message.isActive === false) {
        // Processing completed successfully via progress update
        showStatus(`✅ Processing complete! Created ${message.groupCount} groups.`, 'success');
        await clearGroupingState();
        hideStopButton();

        // Auto-close popup after success
        setTimeout(() => {
          window.close();
        }, 2500);
      } else if (message.phase === 'error' && message.isActive === false) {
        // Processing failed via progress update
        showStatus(`❌ Processing failed`, 'error');
        await clearGroupingState();
        hideStopButton();
      }
    }
  });

  async function updateTabCounts() {
    try {
      // Get all tabs
      const allTabs = await new Promise((resolve) => {
        chrome.tabs.query({}, (tabs) => {
          resolve(tabs.filter(tab =>
            tab.url &&
            !tab.url.startsWith('chrome://') &&
            !tab.url.startsWith('chrome-extension://') &&
            !tab.url.startsWith('moz-extension://') &&
            tab.title &&
            tab.title.trim() !== ''
          ));
        });
      });

      // Get grouping session to find ungrouped tabs
      let groupedTabsSet = new Set();
      try {
        const result = await chrome.storage.session.get(['groupingSession']);
        const session = result.groupingSession;
        if (session && session.groupedTabs) {
          groupedTabsSet = new Set(session.groupedTabs);
        }
      } catch (error) {
        // If we can't get the session, assume no tabs are grouped
        console.log('Could not get grouping session, assuming no tabs grouped');
      }

      const ungroupedTabs = allTabs.filter(tab => !groupedTabsSet.has(tab.id));

      // Update button text
      groupButton.textContent = `Smart Group (${ungroupedTabs.length} new tabs)`;
      fullGroupButton.textContent = `Regroup All (${allTabs.length} tabs)`;

    } catch (error) {
      console.error('Error updating tab counts:', error);
      // Fallback to simple counting
      chrome.tabs.query({}, (tabs) => {
        const count = tabs.length;
        groupButton.textContent = `Smart Group (${count} tabs)`;
        fullGroupButton.textContent = `Regroup All (${count} tabs)`;
      });
    }
  }

  // Check for API key on load
  checkApiKey();

  // Check for existing grouping state on load
  restoreGroupingState();

  // Smart grouping (incremental)
  groupButton.addEventListener('click', () => groupTabs(true));

  // Full regrouping
  fullGroupButton.addEventListener('click', () => groupTabs(false));

  // Stop button
  stopButton.addEventListener('click', async () => {
    try {
      const response = await new Promise((resolve, reject) => {
        chrome.runtime.sendMessage(
          { action: 'stopProcessing' },
          (response) => {
            if (chrome.runtime.lastError) {
              reject(new Error(chrome.runtime.lastError.message));
            } else {
              resolve(response);
            }
          }
        );
      });

      if (response.success) {
        showStatus('Processing stopped by user', 'error');
        hideStopButton();
        await clearGroupingState();
      }
    } catch (error) {
      console.error('Error stopping processing:', error);
    }
  });

  // Settings button
  settingsButton.addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
  });

  async function checkApiKey() {
    try {
      // Check if API key exists
      let hasApiKey = false;
      try {
        const result = await chrome.storage.secure.get(['claudeApiKey']);
        hasApiKey = !!result.claudeApiKey;
      } catch (error) {
        const result = await chrome.storage.local.get(['claudeApiKey']);
        hasApiKey = !!result.claudeApiKey;
      }

      if (!hasApiKey) {
        // Show API key notice
        const notice = document.createElement('div');
        notice.className = 'api-key-notice';
        notice.innerHTML = `
          ⚠️ API key not configured. <a href="#" id="openOptions">Click here to set up your Claude API key</a>.
        `;
        document.body.insertBefore(notice, document.querySelector('.button-group'));

        // Disable buttons
        groupButton.disabled = true;
        fullGroupButton.disabled = true;

        // Add click handler for options link
        document.getElementById('openOptions').addEventListener('click', (e) => {
          e.preventDefault();
          chrome.runtime.openOptionsPage();
        });
      }
    } catch (error) {
      console.error('Error checking API key:', error);
    }
  }

  async function groupTabs(incremental) {
    try {
      // Show stop button and hide regular buttons
      showStopButton();

      const mode = incremental ? 'Smart grouping new tabs...' : 'Regrouping all tabs...';
      showStatus(mode, 'loading');
      showDiagnostics();

      // Send message to background script
      const response = await new Promise((resolve, reject) => {
        chrome.runtime.sendMessage(
          { action: 'groupTabs', incremental },
          (response) => {
            if (chrome.runtime.lastError) {
              reject(new Error(chrome.runtime.lastError.message));
            } else {
              resolve(response);
            }
          }
        );
      });

      if (response.success) {
        let message;
        if (response.isIncremental) {
          if (response.newTabs === 0) {
            message = 'No new tabs to group!';
          } else {
            message = `Processed ${response.newTabs} new tabs into ${response.groups} groups!`;
          }
        } else {
          message = `Successfully organized all tabs into ${response.groups} groups!`;
        }

        showStatus(`✅ ${message}`, 'success');

        // Clear grouping state on success
        await clearGroupingState();
        hideStopButton();

        // Auto-close popup after success
        setTimeout(() => {
          window.close();
        }, 2500);
      } else {
        showStatus(`❌ Error: ${response.message}`, 'error');
        // Clear grouping state on error
        await clearGroupingState();
        hideStopButton();
      }
    } catch (error) {
      console.error('Error grouping tabs:', error);
      showStatus(`❌ Error: ${error.message}`, 'error');
      // Clear grouping state on error
      await clearGroupingState();
      hideStopButton();
    }
  }

  // Get tab count and update UI
  updateTabCounts();
});