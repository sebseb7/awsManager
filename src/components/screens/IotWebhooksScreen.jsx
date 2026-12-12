import React, { useMemo } from 'react';
import { Box, Text, useInput } from 'ink';
import TextInput from 'ink-text-input';
import { buildIotWebhookQrPayload, renderQrLines } from '../../utils/qrCode.js';

const maskWebhookUrl = (url = '', secret = '') => {
  if (!secret || secret.length <= 10) return url;
  const masked = `${secret.slice(0, 7)}••••••••${secret.slice(-4)}`;
  return url.replace(secret, masked);
};

export const CreatedIotKeyModal = ({ cred, onTestPush, onDismiss }) => {
  useInput((input, key) => {
    if (input === 't' || input === 'T') {
      onTestPush?.(cred);
      return;
    }
    if (key.return || key.escape) {
      onDismiss?.();
    }
  });

  const qrLines = useMemo(() => {
    if (!cred) return [];
    const payload = buildIotWebhookQrPayload(cred);
    return renderQrLines(payload, { margin: 2, errorCorrectionLevel: 'L' });
  }, [cred]);

  return (
    <Box flexDirection="column" borderStyle="round" borderColor="green" padding={1}>
      <Text bold color="green">
        POS WebSocket Key &amp; Pos420 QR Ready — {cred.channelId}
      </Text>
      <Box marginTop={1}>
        <Text color="yellow" bold>
          Scan this QR code in Pos420 (Settings -&gt; SumUp -&gt; Scan from AWS Manager) or save the
          Secret Access Key now.
        </Text>
      </Box>
      <Box flexDirection="column" marginTop={1}>
        <Text>
          <Text color="cyan">IAM User:        </Text>
          <Text bold>{cred.userName}</Text>
          <Text dimColor> (/iot-webhook-users/ · subscribe-only)</Text>
        </Text>
        <Text>
          <Text color="cyan">Webhook URL:     </Text>
          <Text>{cred.webhookUrl}</Text>
        </Text>
        <Text>
          <Text color="cyan">IoT WSS Broker:  </Text>
          <Text>wss://{cred.iotEndpoint}:443/mqtt</Text>
        </Text>
        <Text>
          <Text color="cyan">MQTT Topic:      </Text>
          <Text>{cred.iotTopic}</Text>
          <Text dimColor> (Client IDs: {cred.clientPrefix}-*)</Text>
        </Text>
        <Text>
          <Text color="cyan">Access Key ID:   </Text>
          <Text bold color="green">{cred.accessKeyId}</Text>
        </Text>
        <Text>
          <Text color="cyan">Secret Key:      </Text>
          <Text bold color="yellow">{cred.secretAccessKey}</Text>
        </Text>
      </Box>
      {qrLines.length > 0 && (
        <Box flexDirection="column" marginTop={1}>
          {qrLines.map((line, idx) => (
            <Text key={idx} color="black" backgroundColor="white">
              {line}
            </Text>
          ))}
        </Box>
      )}
      <Box marginTop={1}>
        <Text dimColor>
          QR JSON (pos420settings): sumupwebhook, sumupiotendpoint, sumupiotregion, sumupiottopic,
          sumupiotclientprefix, sumupiotaccesskey, sumupiotsecretkey
        </Text>
      </Box>
      <Box marginTop={1}>
        <Text dimColor>
          Press &apos;t&apos; to send a live test webhook push, or Enter/Esc to close
        </Text>
      </Box>
    </Box>
  );
};

const AddIotChannelForm = ({ channelInput, setChannelInput, onSubmit, onCancel }) => {
  useInput((input, key) => {
    if (key.escape) {
      onCancel?.();
    }
  });

  return (
    <Box flexDirection="column" borderStyle="round" borderColor="cyan" padding={1}>
      <Text bold color="cyan">
        Create Zero-Lambda Shop / Merchant Webhook Channel
      </Text>
      <Box marginTop={1}>
        <Text dimColor>
          Provisions an isolated capability URL with Draft-04 JSON Schema validation, VTL payload
          sanitizer, MQTT topic pos420/webhooks/&lt;channel&gt;, and initial POS WebSocket QR key.
        </Text>
      </Box>
      <Box marginTop={1}>
        <Text color="cyan">Channel / Shop ID: </Text>
        <TextInput
          value={channelInput || ''}
          placeholder="berlin-mitte or mk10cl2a"
          focus
          showCursor
          onChange={(val) =>
            setChannelInput?.(val.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 32))
          }
          onSubmit={onSubmit}
        />
      </Box>
      <Box marginTop={1}>
        <Text dimColor>Press Enter to create channel &amp; POS QR key, or Esc to cancel</Text>
      </Box>
    </Box>
  );
};

const IotWebhooksScreen = ({
  selectedAccount,
  iotOverview,
  loading,
  selectedIotChannelIndex = 0,
  showAddIotChannel = false,
  iotChannelInput = '',
  setIotChannelInput,
  submitAddIotChannel,
  cancelAddIotChannel,
  iotConfirmAction = null,
  createdIotKeyResult = null,
  dismissCreatedIotKeyResult,
  sendLiveTestWebhook,
  statusMessage,
}) => {
  if (createdIotKeyResult) {
    return (
      <CreatedIotKeyModal
        cred={createdIotKeyResult}
        onTestPush={(cred) => {
          dismissCreatedIotKeyResult?.();
          sendLiveTestWebhook?.(cred.webhookUrl, cred.channelId);
        }}
        onDismiss={dismissCreatedIotKeyResult}
      />
    );
  }

  if (showAddIotChannel) {
    return (
      <AddIotChannelForm
        channelInput={iotChannelInput}
        setChannelInput={setIotChannelInput}
        onSubmit={submitAddIotChannel}
        onCancel={cancelAddIotChannel}
      />
    );
  }

  const channels = iotOverview?.channels || [];
  const warnings = iotOverview?.securityWarnings || [];
  const selectedChannel = channels[selectedIotChannelIndex] || null;

  return (
    <Box flexDirection="column">
      <Box marginBottom={1} flexDirection="column" borderStyle="round" borderColor="blue" paddingX={1}>
        <Text>
          <Text bold color="cyan">Account: </Text>
          <Text>{selectedAccount?.profile} ({iotOverview?.region || selectedAccount?.region})</Text>
          <Text dimColor> · </Text>
          <Text bold color="green">Zero-Lambda APIGW -&gt; AWS IoT Core WSS</Text>
        </Text>
        <Text>
          <Text color="cyan">IoT WSS Broker: </Text>
          <Text>
            {iotOverview?.iotEndpoint
              ? `wss://${iotOverview.iotEndpoint}:443/mqtt`
              : 'Loading...'}
          </Text>
        </Text>
        <Text>
          <Text color="cyan">Relay REST API: </Text>
          {iotOverview?.relayApiId ? (
            <Text color="green">
              {iotOverview.relayApiName} ({iotOverview.relayApiId}/{iotOverview.stageName}) ·{' '}
              {iotOverview.stageRateLimit} req/s (burst {iotOverview.stageBurstLimit})
            </Text>
          ) : (
            <Text dimColor>Auto-provisioned when first channel is created</Text>
          )}
        </Text>
      </Box>

      {warnings.map((w) => (
        <Box
          key={w.id}
          marginBottom={1}
          borderStyle="round"
          borderColor="red"
          paddingX={1}
          flexDirection="column"
        >
          <Text color="red" bold>
            ! Security Audit ({String(w.severity || 'high').toUpperCase()}): {w.resourceName}
          </Text>
          <Text>{w.detail}</Text>
        </Box>
      ))}

      {statusMessage && (
        <Box marginBottom={1}>
          <Text color="green">{statusMessage}</Text>
        </Box>
      )}

      {iotConfirmAction && (
        <Box marginBottom={1} borderStyle="round" borderColor="yellow" paddingX={1}>
          <Text color="yellow" bold>
            {iotConfirmAction === 'delete' && selectedChannel
              ? `Delete channel "${selectedChannel.channelId}" and revoke its POS keys? (y/n)`
              : iotConfirmAction === 'rotate' && selectedChannel
                ? `Rotate 192-bit webhook secret URL for "${selectedChannel.channelId}"? (y/n)`
                : iotConfirmAction === 'decommission' && warnings[0]
                  ? `Decommission legacy resource "${warnings[0].resourceName}"? (y/n)`
                  : 'Confirm action? (y/n)'}
          </Text>
        </Box>
      )}

      {loading && !iotOverview ? (
        <Text dimColor>Loading AWS IoT Core &amp; API Gateway webhook channels...</Text>
      ) : channels.length === 0 ? (
        <Box marginY={1} flexDirection="column">
          <Text dimColor>No SumUp / IoT webhook channels provisioned in this region yet.</Text>
          <Text dimColor>Press &apos;a&apos; to create your first isolated shop webhook channel &amp; Pos420 QR.</Text>
        </Box>
      ) : (
        <Box flexDirection="column">
          {channels.map((ch, idx) => {
            const isSelected = idx === selectedIotChannelIndex;
            return (
              <Box
                key={ch.channelId}
                flexDirection="column"
                paddingLeft={isSelected ? 1 : 0}
                marginBottom={1}
              >
                <Text color={isSelected ? 'green' : undefined}>
                  {isSelected ? '\u25b8 ' : '  '}
                  <Text bold>{ch.channelId}</Text>
                  <Text dimColor> · Topic: </Text>
                  <Text color="cyan">{ch.iotTopic}</Text>
                  <Text dimColor> · Client: </Text>
                  <Text>{ch.clientPrefix}-*</Text>
                  <Text dimColor> · </Text>
                  <Text color={ch.keyCount > 0 ? 'green' : 'yellow'}>
                    [{ch.keyCount} POS key{ch.keyCount === 1 ? '' : 's'}]
                  </Text>
                </Text>
                <Box paddingLeft={4}>
                  <Text dimColor>URL: {maskWebhookUrl(ch.webhookUrl, ch.hookSecret)}</Text>
                </Box>
              </Box>
            );
          })}
        </Box>
      )}

      <Box marginTop={1}>
        <Text dimColor>
          [a] Create channel  [k/Enter] POS keys &amp; QR  [t] Test live push  [r] Rotate URL
          {warnings.length > 0 ? '  [x] Decommission audit warning' : ''}  [d] Delete  [Esc] Back
        </Text>
      </Box>
    </Box>
  );
};

export default IotWebhooksScreen;
