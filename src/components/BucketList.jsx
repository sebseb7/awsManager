import React from 'react';
import { Box, Text } from 'ink';

const BucketList = ({ buckets, loading, selectedIndex = 0 }) => {
  if (loading) {
    return (
      <Box>
        <Text>Loading S3 buckets...</Text>
      </Box>
    );
  }

  if (buckets.length === 0) {
    return (
      <Box>
        <Text dimColor>No S3 buckets found in this account</Text>
      </Box>
    );
  }

  return (
    <Box flexDirection="column">
      <Box>
        <Text bold>{'  '}{'Bucket Name'.padEnd(36)}</Text>
        <Text bold>{'CORS'.padEnd(20)}</Text>
        <Text bold>Created (UTC)</Text>
      </Box>
      {buckets.map((bucket, index) => {
        const isSelected = index === selectedIndex;
        const color = isSelected ? 'cyan' : undefined;
        const nameDisplay = bucket.name.length > 34 ? `${bucket.name.slice(0, 31)}...` : bucket.name;
        const corsOn = bucket.corsEnabled === true;
        const corsUnknown = bucket.corsEnabled === null || bucket.corsEnabled === undefined;
        const corsLabelRaw = corsOn
          ? bucket.corsSummary
            ? `ON (${bucket.corsSummary})`
            : 'ON'
          : corsUnknown
            ? '?'
            : 'OFF';
        const corsDisplay =
          corsLabelRaw.length > 18 ? `${corsLabelRaw.slice(0, 15)}...` : corsLabelRaw;
        const corsColor = isSelected
          ? 'cyan'
          : corsOn
            ? 'green'
            : corsUnknown
              ? 'yellow'
              : 'gray';

        return (
          <Box key={bucket.name}>
            <Text color={color}>
              {isSelected ? '▸ ' : '  '}
              {nameDisplay.padEnd(36)}
            </Text>
            <Text color={corsColor} bold={corsOn}>
              {corsDisplay.padEnd(20)}
            </Text>
            <Text color={color}>{bucket.formattedDate}</Text>
          </Box>
        );
      })}
    </Box>
  );
};

export default BucketList;
