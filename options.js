// Options page script for AI Tab Grouper extension

document.addEventListener('DOMContentLoaded', function() {
  const apiKeyInput = document.getElementById('apiKey');
  const toggleVisibility = document.getElementById('toggleVisibility');
  const saveButton = document.getElementById('saveKey');
  const testButton = document.getElementById('testKey');
  const statusDiv = document.getElementById('status');

  // Load existing API key
  loadApiKey();

  // Toggle password visibility
  toggleVisibility.addEventListener('click', function() {
    if (apiKeyInput.type === 'password') {
      apiKeyInput.type = 'text';
      toggleVisibility.textContent = '🙈';
    } else {
      apiKeyInput.type = 'password';
      toggleVisibility.textContent = '👁️';
    }
  });

  // Save API key
  saveButton.addEventListener('click', saveApiKey);

  // Test API key
  testButton.addEventListener('click', testApiKey);

  async function loadApiKey() {
    try {
      const result = await chrome.storage.secure.get(['claudeApiKey']);
      if (result.claudeApiKey) {
        apiKeyInput.value = result.claudeApiKey;
      }
    } catch (error) {
      // Fallback to regular storage if secure storage not available
      try {
        const result = await chrome.storage.local.get(['claudeApiKey']);
        if (result.claudeApiKey) {
          apiKeyInput.value = result.claudeApiKey;
        }
      } catch (e) {
        console.error('Error loading API key:', e);
      }
    }
  }

  async function saveApiKey() {
    const apiKey = apiKeyInput.value.trim();

    if (!apiKey) {
      showStatus('Please enter an API key', 'error');
      return;
    }

    if (!apiKey.startsWith('sk-ant-')) {
      showStatus('Invalid API key format. Key should start with "sk-ant-"', 'error');
      return;
    }

    try {
      // Try to use secure storage first, fallback to local storage
      try {
        await chrome.storage.secure.set({ claudeApiKey: apiKey });
      } catch (error) {
        await chrome.storage.local.set({ claudeApiKey: apiKey });
      }

      showStatus('API key saved successfully!', 'success');
    } catch (error) {
      console.error('Error saving API key:', error);
      showStatus('Failed to save API key: ' + error.message, 'error');
    }
  }

  async function testApiKey() {
    const apiKey = apiKeyInput.value.trim();

    if (!apiKey) {
      showStatus('Please enter an API key first', 'error');
      return;
    }

    showStatus('Testing connection...', 'loading');
    testButton.disabled = true;

    try {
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
          max_tokens: 50,
          messages: [{
            role: 'user',
            content: 'Test connection - please respond with "Connection successful"'
          }]
        })
      });

      if (response.ok) {
        showStatus('✅ Connection successful! API key is working.', 'success');
      } else {
        const errorText = await response.text();
        showStatus(`❌ Connection failed: ${response.status} - ${errorText}`, 'error');
      }
    } catch (error) {
      showStatus(`❌ Connection error: ${error.message}`, 'error');
    } finally {
      testButton.disabled = false;
    }
  }

  function showStatus(message, type) {
    statusDiv.className = `status ${type}`;
    statusDiv.textContent = message;
    statusDiv.style.display = 'block';

    if (type === 'success') {
      setTimeout(() => {
        statusDiv.style.display = 'none';
      }, 3000);
    }
  }
});