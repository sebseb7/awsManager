import React from 'react';
import { Box, Text, useInput } from 'ink';

const formatTs = (iso) => {
  if (!iso || iso === '-') return '-';
  return String(iso).slice(0, 16).replace('T', ' ');
};

const NotificationDetailModal = ({ detail, onClose }) => {
  useInput((input, key) => {
    if (key.escape || key.return || input === 'q') {
      onClose?.();
    }
  });

  if (!detail) return null;

  const bodyLines = String(
    detail.completeDescription || detail.paragraphSummary || 'No message body provided.'
  )
    .split(/\r?\n/)
    .slice(0, 16);

  return (
    <Box flexDirection="column" borderStyle="round" borderColor="yellow" padding={1}>
      <Text bold color="yellow">
        {detail.headline || 'AWS Notification Details'}
      </Text>
      <Box marginTop={1} flexDirection="column">
        <Text>
          <Text color="cyan">Type / Status: </Text>
          <Text bold>{detail.notificationType}</Text> / <Text bold>{detail.eventStatus}</Text>
          <Text dimColor> · Region: {detail.eventOriginRegion || 'global'}</Text>
          <Text dimColor> · Received: {formatTs(detail.creationTime)}</Text>
        </Text>
        {detail.source ? (
          <Text>
            <Text color="cyan">Source / Event: </Text>
            <Text>{detail.source}</Text>
            {detail.eventType ? <Text dimColor> ({detail.eventType})</Text> : null}
          </Text>
        ) : null}
        {detail.startTime ? (
          <Text>
            <Text color="cyan">Start Time:    </Text>
            <Text>{formatTs(detail.startTime)} UTC</Text>
          </Text>
        ) : null}
      </Box>
      <Box flexDirection="column" marginTop={1}>
        {bodyLines.map((line, i) => (
          <Text key={i}>{line.slice(0, 108)}</Text>
        ))}
      </Box>
      {detail.sourceEventDetailUrl ? (
        <Box marginTop={1}>
          <Text color="blue">Ref: {detail.sourceEventDetailUrl.slice(0, 104)}</Text>
        </Box>
      ) : null}
      <Box marginTop={1}>
        <Text dimColor>Press Enter or Esc to close notification details</Text>
      </Box>
    </Box>
  );
};

const NotificationsScreen = ({
  selectedAccount,
  notificationsOverview = null,
  notificationsFilter = 'all', // 'all' | 'managed' | 'attention'
  selectedNotificationIndex = 0,
  notificationDetail = null,
  closeNotificationDetail,
  loading = false,
  statusMessage = null,
}) => {
  if (notificationDetail) {
    return <NotificationDetailModal detail={notificationDetail} onClose={closeNotificationDetail} />;
  }

  const allItems = notificationsOverview?.notifications || [];
  const items = allItems.filter((n) => {
    if (notificationsFilter === 'managed') return n.category === 'managed';
    if (notificationsFilter === 'attention') {
      const st = String(n.eventStatus || '').toUpperCase();
      const nt = String(n.notificationType || '').toUpperCase();
      return st === 'UNHEALTHY' || nt === 'ALERT' || nt === 'WARNING';
    }
    return true;
  });

  return (
    <Box flexDirection="column">
      <Box flexDirection="column" borderStyle="round" borderColor="blue" paddingX={1} marginBottom={1}>
        <Text>
          <Text bold color="cyan">Account: </Text>
          <Text>{selectedAccount?.profile} (us-east-1)</Text>
          <Text dimColor> · </Text>
          <Text bold color={notificationsFilter === 'all' ? 'yellow' : 'gray'}>
            All ({allItems.length})
          </Text>
          <Text dimColor> | </Text>
          <Text bold color={notificationsFilter === 'managed' ? 'yellow' : 'gray'}>
            AWS Managed ({notificationsOverview?.managedCount ?? 0})
          </Text>
          <Text dimColor> | </Text>
          <Text bold color={notificationsFilter === 'attention' ? 'yellow' : 'gray'}>
            Alerts ({notificationsOverview?.alertCount ?? 0})
          </Text>
        </Text>
        <Text>
          <Text color="cyan">Unhealthy: </Text>
          <Text bold color={(notificationsOverview?.unhealthyCount ?? 0) > 0 ? 'red' : 'green'}>
            {notificationsOverview?.unhealthyCount ?? 0}
          </Text>
          <Text dimColor>  |  </Text>
          <Text color="cyan">Hubs: </Text>
          <Text>
            {notificationsOverview?.hubRegions?.length
              ? notificationsOverview.hubRegions.join(', ')
              : 'Global (us-east-1)'}
          </Text>
        </Text>
      </Box>

      {statusMessage && (
        <Box marginBottom={1}>
          <Text color="green">{statusMessage}</Text>
        </Box>
      )}

      {loading && !notificationsOverview ? (
        <Text dimColor>Loading AWS Account Notifications...</Text>
      ) : items.length === 0 ? (
        <Text dimColor>No AWS account notifications match this filter.</Text>
      ) : (
        <Box flexDirection="column">
          <Box>
            <Text bold color="gray">
              {'  '}
              {'Type'.padEnd(13)}
              {'Status'.padEnd(10)}
              {'Region'.padEnd(13)}
              {'Received'.padEnd(17)}
              {'Headline'}
            </Text>
          </Box>
          {items.slice(0, 14).map((item, idx) => {
            const isSelected = idx === selectedNotificationIndex;
            const isAlert =
              String(item.eventStatus).toUpperCase() === 'UNHEALTHY' ||
              String(item.notificationType).toUpperCase() === 'ALERT' ||
              String(item.notificationType).toUpperCase() === 'WARNING';
            return (
              <Box key={item.arn}>
                <Text color={isSelected ? 'green' : undefined} bold={isSelected}>
                  {isSelected ? '▸ ' : '  '}
                </Text>
                <Text color={isAlert ? 'yellow' : 'cyan'} bold={isAlert}>
                  {String(item.notificationType || '-').slice(0, 12).padEnd(13)}
                </Text>
                <Text color={String(item.eventStatus).toUpperCase() === 'UNHEALTHY' ? 'red' : 'green'}>
                  {String(item.eventStatus || '-').slice(0, 9).padEnd(10)}
                </Text>
                <Text dimColor>{String(item.eventOriginRegion || 'global').slice(0, 12).padEnd(13)}</Text>
                <Text dimColor>{formatTs(item.creationTime).padEnd(17)}</Text>
                <Text color={isSelected ? 'green' : undefined} bold={isSelected}>
                  {String(item.headline || '').slice(0, 62)}
                </Text>
              </Box>
            );
          })}
        </Box>
      )}

      <Box marginTop={1}>
        <Text dimColor>
          ↑/↓ navigate · Enter read full message · f cycle filter (All/Managed/Alerts) · r refresh · Esc back
        </Text>
      </Box>
    </Box>
  );
};

export default NotificationsScreen;
