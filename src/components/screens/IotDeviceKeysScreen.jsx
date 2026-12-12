import React from 'react';
import { Box, Text, useInput } from 'ink';
import TextInput from 'ink-text-input';
import { CreatedIotKeyModal } from './IotWebhooksScreen.jsx';

const AddIotDeviceKeyForm = ({ channelId, userName, setUserName, onSubmit, onCancel }) => {
  useInput((input, key) => {
    if (key.escape) {
      onCancel?.();
    }
  });

  return (
    <Box flexDirection="column" borderStyle="round" borderColor="cyan" padding={1}>
      <Text bold color="cyan">
        Add Scoped POS WebSocket Key (/iot-webhook-users/) for &quot;{channelId}&quot;
      </Text>
      <Box marginTop={1}>
        <Text color="cyan">IAM Username (optional): </Text>
        <TextInput
          value={userName || ''}
          placeholder={`iot-${channelId}`}
          focus
          showCursor
          onChange={setUserName}
          onSubmit={onSubmit}
        />
      </Box>
      <Box marginTop={1}>
        <Text dimColor>Press Enter to create key &amp; show Pos420 QR, or Esc to cancel</Text>
      </Box>
    </Box>
  );
};

const IotDeviceKeysScreen = ({
  selectedAccount,
  selectedIotChannel,
  iotDeviceKeys = [],
  loading,
  selectedIotKeyIndex = 0,
  showAddIotKey = false,
  iotKeyUserName = '',
  setIotKeyUserName,
  submitAddIotKey,
  cancelAddIotKey,
  iotKeyConfirmAction = null,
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

  if (showAddIotKey) {
    return (
      <AddIotDeviceKeyForm
        channelId={selectedIotChannel?.channelId || ''}
        userName={iotKeyUserName}
        setUserName={setIotKeyUserName}
        onSubmit={submitAddIotKey}
        onCancel={cancelAddIotKey}
      />
    );
  }

  const targetKey = iotDeviceKeys[selectedIotKeyIndex] || null;

  return (
    <Box flexDirection="column">
      <Box marginBottom={1} flexDirection="column" borderStyle="round" borderColor="cyan" paddingX={1}>
        <Text>
          <Text bold color="cyan">Channel: </Text>
          <Text bold>{selectedIotChannel?.channelId}</Text>
          <Text dimColor> ({selectedAccount?.profile} · {selectedIotChannel?.region})</Text>
        </Text>
        <Text>
          <Text color="cyan">Topic:   </Text>
          <Text>{selectedIotChannel?.iotTopic}</Text>
          <Text dimColor> · Client IDs: {selectedIotChannel?.clientPrefix}-*</Text>
        </Text>
      </Box>

      {statusMessage && (
        <Box marginBottom={1}>
          <Text color="green">{statusMessage}</Text>
        </Box>
      )}

      {iotKeyConfirmAction && targetKey && (
        <Box marginBottom={1} borderStyle="round" borderColor="yellow" paddingX={1}>
          <Text color="yellow" bold>
            {iotKeyConfirmAction === 'revoke'
              ? `Revoke POS WebSocket IAM user "${targetKey.userName}"? (y/n)`
              : `Rotate access key for "${targetKey.userName}" and show new Pos420 QR? (y/n)`}
          </Text>
        </Box>
      )}

      {loading && iotDeviceKeys.length === 0 ? (
        <Text dimColor>Loading POS WebSocket IAM keys...</Text>
      ) : iotDeviceKeys.length === 0 ? (
        <Box marginY={1}>
          <Text dimColor>
            No POS WebSocket keys yet for &quot;{selectedIotChannel?.channelId}&quot;. Press
            &apos;a&apos; or &apos;n&apos; to create one and display a Pos420 QR code.
          </Text>
        </Box>
      ) : (
        <Box flexDirection="column">
          {iotDeviceKeys.map((u, idx) => {
            const isSelected = idx === selectedIotKeyIndex;
            const keySummary =
              (u.accessKeys || []).map((k) => `${k.accessKeyId} (${k.status})`).join(', ') ||
              'No active keys';
            return (
              <Box key={u.userName} paddingLeft={isSelected ? 1 : 0}>
                <Text color={isSelected ? 'green' : undefined}>
                  {isSelected ? '\u25b8 ' : '  '}
                  <Text bold>{u.userName}</Text>
                  <Text dimColor> · {keySummary} · Created: {u.createdAt} · Last used: </Text>
                  <Text>{u.lastUsedAt || 'Never'}</Text>
                </Text>
              </Box>
            );
          })}
        </Box>
      )}

      <Box marginTop={1}>
        <Text dimColor>
          [a/n] Add POS key &amp; QR  [r] Rotate key &amp; QR  [t] Test live push  [d] Revoke key
          [Esc] Back
        </Text>
      </Box>
    </Box>
  );
};

export default IotDeviceKeysScreen;
