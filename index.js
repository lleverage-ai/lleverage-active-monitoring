/**
 * Active Monitoring for Lleverage Platform
 * Runs every 15 minutes to check platform health and sends Slack notifications on failures
 */

const https = require('https');
const { URL } = require('url');
const FormData = require('form-data');
const fs = require('fs');

/**
 * Generates a dummy CSV file content
 */
function generateDummyCSV() {
  return `id,name,value,status
1,Test Item A,100,active
2,Test Item B,200,active
3,Test Item C,300,inactive
4,Test Item D,400,active
5,Test Item E,500,active`;
}

/**
 * Makes HTTP request to the monitoring API
 */
async function makeRequest(url, filePath, text) {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(url);
    const form = new FormData();
    
    // Add file: use provided path or generate dummy CSV
    if (filePath && fs.existsSync(filePath)) {
      form.append('File', fs.createReadStream(filePath), {
        filename: filePath.split('/').pop() || 'file.csv',
        contentType: 'text/csv'
      });
    } else {
      form.append('File', Buffer.from(generateDummyCSV()), {
        filename: 'test.csv',
        contentType: 'text/csv'
      });
    }
    
    // Add Text field
    form.append('Text', text || '1');

    const options = {
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || 443,
      path: parsedUrl.pathname + parsedUrl.search,
      method: 'POST',
      headers: form.getHeaders(),
      timeout: 60000
    };

    const req = https.request(options, (res) => {
      let data = '';
      
      res.on('data', (chunk) => {
        data += chunk;
      });

      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(new Error(`HTTP ${res.statusCode}: ${data || 'No response body'}`));
          return;
        }

        if (!data || data.trim() === '') {
          reject(new Error(`Empty response from server (HTTP ${res.statusCode})`));
          return;
        }

        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(new Error(`Failed to parse response: ${e.message}`));
        }
      });

      res.on('error', reject);
    });

    req.on('error', reject);
    req.setTimeout(60000, () => {
      req.destroy();
      reject(new Error('Request timeout after 60 seconds'));
    });
    
    form.pipe(req);
  });
}

/**
 * Sends Slack notification
 */
async function sendSlackNotification(webhookUrl, message) {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(webhookUrl);
    const payload = JSON.stringify(message);
    
    const options = {
      hostname: parsedUrl.hostname,
      port: 443,
      path: parsedUrl.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
      }
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(data);
        } else {
          reject(new Error(`Slack API error: ${res.statusCode}`));
        }
      });
    });

    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

/**
 * Formats test results into a Slack message
 */
function formatSlackMessage(results, error = null) {
  if (error) {
    return {
      text: '🚨 *Lleverage Platform Active Monitoring - CRITICAL FAILURE*',
      blocks: [
        {
          type: 'header',
          text: { type: 'plain_text', text: '🚨 Lleverage Platform Active Monitoring - CRITICAL FAILURE', emoji: true }
        },
        {
          type: 'section',
          fields: [
            { type: 'mrkdwn', text: `*Status:*\n❌ Platform Unreachable` },
            { type: 'mrkdwn', text: `*Time:*\n${new Date().toLocaleString()}` }
          ]
        },
        {
          type: 'section',
          text: { type: 'mrkdwn', text: `*Error Details:*\n\`\`\`${error.message || error}\`\`\`` }
        },
        {
          type: 'context',
          elements: [{ type: 'mrkdwn', text: 'The platform may be down. Please investigate immediately.' }]
        }
      ]
    };
  }

  // Check for failed components
  const failedTests = results.tests ? Object.entries(results.tests).filter(([_, passed]) => !passed).map(([test]) => test) : [];
  const failedProviders = results.providers ? Object.entries(results.providers).filter(([_, passed]) => !passed).map(([provider]) => provider) : [];

  if (failedTests.length === 0 && failedProviders.length === 0) {
    return null; // All tests passed
  }

  const failedComponents = [];
  if (failedTests.length > 0) failedComponents.push(`*Tests:* ${failedTests.map(t => `\`${t}\``).join(', ')}`);
  if (failedProviders.length > 0) failedComponents.push(`*Providers:* ${failedProviders.map(p => `\`${p}\``).join(', ')}`);

  const passingTests = results.tests ? Object.entries(results.tests).filter(([_, passed]) => passed).map(([test]) => `✅ ${test}`).join('\n') || 'None' : 'None';
  const passingProviders = results.providers ? Object.entries(results.providers).filter(([_, passed]) => passed).map(([provider]) => `✅ ${provider}`).join('\n') || 'None' : 'None';

  return {
    text: '⚠️ *Lleverage Platform Active Monitoring - Component Failure*',
    blocks: [
      {
        type: 'header',
        text: { type: 'plain_text', text: '⚠️ Lleverage Platform Active Monitoring - Component Failure', emoji: true }
      },
      {
        type: 'section',
        fields: [
          { type: 'mrkdwn', text: `*Status:*\n⚠️ Some components failed` },
          { type: 'mrkdwn', text: `*Time:*\n${new Date().toLocaleString()}` }
        ]
      },
      {
        type: 'section',
        text: { type: 'mrkdwn', text: `*Failed Components:*\n${failedComponents.join('\n')}` }
      },
      {
        type: 'section',
        fields: [
          { type: 'mrkdwn', text: `*Passing Tests:*\n${passingTests}` },
          { type: 'mrkdwn', text: `*Passing Providers:*\n${passingProviders}` }
        ]
      },
      {
        type: 'context',
        elements: [{ type: 'mrkdwn', text: 'Please investigate the failed components.' }]
      }
    ]
  };
}

/**
 * Main handler function
 */
async function runActiveMonitoring(req, res) {
  const apiUrl = process.env.SMOKE_TEST_API_URL || 'https://lqnc85.lleverage.run/li8yb6pr';
  const slackWebhookUrl = process.env.SLACK_WEBHOOK_URL;
  const filePath = process.env.TEST_FILE_PATH;
  const text = process.env.TEST_TEXT || '1';

  if (!slackWebhookUrl) {
    throw new Error('SLACK_WEBHOOK_URL is required');
  }

  let results = null;
  let error = null;

  try {
    results = await makeRequest(apiUrl, filePath, text);
  } catch (err) {
    error = err;
  }

  const slackMessage = formatSlackMessage(results, error);
  
  if (slackMessage) {
    await sendSlackNotification(slackWebhookUrl, slackMessage);
  }

  const response = {
    success: true,
    timestamp: new Date().toISOString(),
    results: results,
    error: error ? error.message : null,
    notificationSent: slackMessage !== null
  };

  // Handle HTTP response if res object provided
  if (res && typeof res.send === 'function') {
    return res.status(200).json(response);
  }

  return {
    statusCode: 200,
    body: JSON.stringify(response)
  };
}

// Export for Cloud Functions
exports.activeMonitoring = runActiveMonitoring;

// For direct execution
if (require.main === module) {
  runActiveMonitoring()
    .then((result) => {
      console.log('Execution completed:', result.body ? JSON.parse(result.body) : result);
      process.exit(0);
    })
    .catch((err) => {
      console.error('Execution failed:', err);
      process.exit(1);
    });
}
