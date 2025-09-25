// Test script to verify Claude API connection
// Set your API key as environment variable: CLAUDE_API_KEY=sk-ant-...
const CLAUDE_API_KEY = process.env.CLAUDE_API_KEY || '';
const CLAUDE_API_URL = 'https://api.anthropic.com/v1/messages';

if (!CLAUDE_API_KEY) {
  console.error('❌ Error: CLAUDE_API_KEY environment variable not set');
  console.log('Usage: CLAUDE_API_KEY=sk-ant-... node test-api.js');
  process.exit(1);
}

async function testClaudeAPI() {
  console.log('Testing Claude API connection...');
  console.log('API Key (first 20 chars):', CLAUDE_API_KEY.substring(0, 20) + '...');
  console.log('API URL:', CLAUDE_API_URL);

  const testCases = [
    {
      name: 'Test 1: API version 2023-06-01 with Claude 3.5 Sonnet',
      version: '2023-06-01',
      model: 'claude-3-5-sonnet-20241022'
    },
    {
      name: 'Test 2: API version 2024-01-01 with Claude 3.5 Sonnet',
      version: '2024-01-01',
      model: 'claude-3-5-sonnet-20241022'
    },
    {
      name: 'Test 3: API version 2023-06-01 with Claude Sonnet 4',
      version: '2023-06-01',
      model: 'claude-sonnet-4-20250514'
    },
    {
      name: 'Test 4: API version 2024-01-01 with Claude Sonnet 4',
      version: '2024-01-01',
      model: 'claude-sonnet-4-20250514'
    }
  ];

  for (const testCase of testCases) {
    console.log(`\n--- ${testCase.name} ---`);

    try {
      const response = await fetch(CLAUDE_API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': CLAUDE_API_KEY,
          'anthropic-version': testCase.version
        },
        body: JSON.stringify({
          model: testCase.model,
          max_tokens: 50,
          messages: [{
            role: 'user',
            content: 'Say "API test successful" in JSON format: {"status": "success", "message": "API test successful"}'
          }]
        })
      });

      console.log('Response status:', response.status);
      console.log('Response headers:', Object.fromEntries(response.headers.entries()));

      if (!response.ok) {
        const errorText = await response.text();
        console.log('Error response body:', errorText);
        console.log('❌ FAILED');
      } else {
        const data = await response.json();
        console.log('Response data:', data);
        console.log('✅ SUCCESS');

        // If we get a successful response, we can stop testing
        console.log('\n🎉 Found working configuration!');
        console.log(`Use: anthropic-version: "${testCase.version}", model: "${testCase.model}"`);
        break;
      }
    } catch (error) {
      console.log('Network/Parse error:', error.message);
      console.log('❌ FAILED');
    }

    // Add delay between requests
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
}

// Run the test
testClaudeAPI().catch(console.error);