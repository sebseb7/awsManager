import React from 'react';
import { Box, Text, useInput } from 'ink';
import TextInput from 'ink-text-input';

const getIdentityDomain = (identity) => {
  if (identity?.domain) return identity.domain;
  const trimmed = (identity?.identityName || '').trim().replace(/\.$/, '');
  const atIdx = trimmed.lastIndexOf('@');
  return atIdx >= 0 ? trimmed.slice(atIdx + 1) : trimmed;
};

const AddSesIdentityForm = ({ identityInput, setIdentityInput, onSubmit, onCancel }) => {
  useInput((input, key) => {
    if (key.escape) {
      onCancel?.();
    }
  });

  return (
    <Box flexDirection="column" borderStyle="round" borderColor="cyan" padding={1}>
      <Text bold color="cyan">Add Amazon SES Identity (Domain or Email Address)</Text>
      <Box marginTop={1}>
        <Box flexShrink={0}>
          <Text color="cyan">Domain or Email: </Text>
        </Box>
        <TextInput
          value={identityInput}
          placeholder="example.com or noreply@example.com"
          focus={true}
          showCursor
          onChange={setIdentityInput}
          onSubmit={onSubmit}
        />
      </Box>
      <Box marginTop={1}>
        <Text dimColor>
          If the domain matches a Route53 zone in your accounts, its DKIM CNAME and DMARC TXT (_dmarc) records are published automatically.
        </Text>
      </Box>
      <Box>
        <Text dimColor>
          For email addresses, check the inbox for the Amazon SES verification email and click the provided link.
        </Text>
      </Box>
      <Box marginTop={1}>
        <Text dimColor>Press Enter to create identity, or Esc to cancel</Text>
      </Box>
    </Box>
  );
};

const DkimRecordsModal = ({ identity, region, onPublish, onPublishMx, onClose }) => {
  const isDomain = identity.identityType === 'DOMAIN';
  useInput((input, key) => {
    if (key.escape || key.return) {
      onClose?.();
      return;
    }
    if (input === 'p') {
      onPublish?.();
      return;
    }
    if (input === 'm' && isDomain) {
      onPublishMx?.();
    }
  });

  const cleanDomain = getIdentityDomain(identity);
  const tokens = identity.dkimTokens || [];
  const mxValue =
    identity.mxRecordValue || `10 inbound-smtp.${region || 'us-east-1'}.amazonaws.com`;

  return (
    <Box flexDirection="column" borderStyle="round" borderColor="cyan" padding={1}>
      <Text bold color="cyan">
        SES DNS Records ({isDomain ? 'DKIM, DMARC & Inbound MX' : 'DKIM & DMARC'}) for &quot;{identity.identityName}&quot;
        {identity.matchedZoneName
          ? ` (Route53 zone: ${identity.matchedZoneName} on ${identity.matchedZoneProfile})`
          : ''}
      </Text>
      <Box flexDirection="column" marginTop={1}>
        <Box>
          <Text bold>{'Type'.padEnd(7)}</Text>
          <Text bold>{'Name'.padEnd(56)}</Text>
          <Text bold>Value</Text>
        </Box>
        {tokens.map((token) => (
          <Box key={token}>
            <Text color="yellow">{'CNAME'.padEnd(7)}</Text>
            <Text color="cyan">{`${token}._domainkey.${cleanDomain}`.padEnd(56)}</Text>
            <Text>{`${token}.dkim.amazonses.com`}</Text>
          </Box>
        ))}
        <Box>
          <Text color="green">{'TXT'.padEnd(7)}</Text>
          <Text color="cyan">{`_dmarc.${cleanDomain}`.padEnd(56)}</Text>
          <Text>&quot;v=DMARC1; p=none;&quot;</Text>
        </Box>
        {isDomain && (
          <Box>
            <Text color="blue">{'MX'.padEnd(7)}</Text>
            <Text color="cyan">{cleanDomain.padEnd(56)}</Text>
            <Text>
              {mxValue}
              {identity.mxRecordPublished ? ' [Published]' : ''}
            </Text>
          </Box>
        )}
      </Box>
      {isDomain && identity.mxExistingValue && !identity.mxRecordPublished && (
        <Box marginTop={1}>
          <Text color="yellow">
            Note: Existing MX record ({identity.mxExistingValue}) will be replaced if you publish SES MX.
          </Text>
        </Box>
      )}
      <Box marginTop={1}>
        <Text dimColor>
          {isDomain
            ? "Press 'p' to publish DKIM/DMARC, 'm' to publish inbound MX to Route53, or Enter/Esc to close"
            : "Press 'p' to publish missing DKIM/DMARC records to Route53, or Enter/Esc to close"}
        </Text>
      </Box>
    </Box>
  );
};

const SesScreen = ({
  selectedAccount,
  sesIdentities,
  loading,
  selectedSesIndex,
  showAddSesIdentity,
  setShowAddSesIdentity,
  sesIdentityInput,
  setSesIdentityInput,
  addSesIdentity,
  showSesDkimModal,
  setShowSesDkimModal,
  publishSesDkim,
  publishSesMx,
  showDeleteConfirm,
  statusMessage,
}) => {
  const domainCount = sesIdentities.filter((i) => i.identityType === 'DOMAIN').length;
  const emailCount = sesIdentities.filter((i) => i.identityType === 'EMAIL_ADDRESS').length;
  const highlighted = sesIdentities[selectedSesIndex];
  const isModalOpen = showAddSesIdentity || showDeleteConfirm || showSesDkimModal;
  const unverifiedEmails = sesIdentities.filter(
    (i) => i.identityType === 'EMAIL_ADDRESS' && i.verificationStatus !== 'SUCCESS'
  );
  const highlightedNeedsEmailVerification =
    highlighted?.identityType === 'EMAIL_ADDRESS' && highlighted?.verificationStatus !== 'SUCCESS';

  return (
    <Box flexDirection="column" marginBottom={1}>
      <Box marginBottom={1}>
        <Text color="green">
          ✓ Using account: {selectedAccount.name} ({selectedAccount.profile}) — Region: {selectedAccount.region || 'us-east-1'}
        </Text>
      </Box>

      <Box marginBottom={1}>
        <Text>
          <Text bold color="yellow">Domains: {domainCount}</Text>
          <Text dimColor>   |   </Text>
          <Text bold color="cyan">Email Addresses: {emailCount}</Text>
          <Text dimColor>   |   </Text>
          <Text bold>Total: {sesIdentities.length}</Text>
        </Text>
      </Box>

      {statusMessage && !isModalOpen && (
        <Box marginBottom={1}>
          <Text color="green">✓ {statusMessage}</Text>
        </Box>
      )}

      {!isModalOpen && !loading && unverifiedEmails.length > 0 && (
        <Box
          flexDirection="column"
          borderStyle="round"
          borderColor="yellow"
          paddingX={1}
          marginBottom={1}
        >
          <Text bold color="yellow">
            [!] Action required — Email verification pending
          </Text>
          {highlightedNeedsEmailVerification ? (
            <Text>
              Check inbox for <Text color="cyan">{highlighted.identityName}</Text> and click the
              verification link from Amazon SES. Press <Text bold color="yellow">&apos;r&apos;</Text>{' '}
              to resend.
            </Text>
          ) : (
            <Text>
              Check inbox for{' '}
              <Text color="cyan">
                {unverifiedEmails.map((e) => e.identityName).join(', ')}
              </Text>{' '}
              and click the verification link from Amazon SES (select and press{' '}
              <Text bold color="yellow">&apos;r&apos;</Text> to resend).
            </Text>
          )}
        </Box>
      )}

      {showSesDkimModal && highlighted ? (
        <DkimRecordsModal
          identity={highlighted}
          region={selectedAccount.region || 'us-east-1'}
          onPublish={() => {
            setShowSesDkimModal(false);
            publishSesDkim?.();
          }}
          onPublishMx={() => {
            setShowSesDkimModal(false);
            publishSesMx?.();
          }}
          onClose={() => setShowSesDkimModal(false)}
        />
      ) : showAddSesIdentity ? (
        <AddSesIdentityForm
          identityInput={sesIdentityInput}
          setIdentityInput={setSesIdentityInput}
          onSubmit={addSesIdentity}
          onCancel={() => setShowAddSesIdentity(false)}
        />
      ) : showDeleteConfirm && highlighted ? (
        <Box flexDirection="column">
          <Box marginBottom={1}>
            <Text color="yellow" bold>Delete Amazon SES Identity Confirmation</Text>
          </Box>
          <Box marginBottom={1}>
            <Text>Are you sure you want to delete this SES identity?</Text>
          </Box>
          <Box marginBottom={1}>
            <Text color="cyan" bold>  Identity: {highlighted.identityName}</Text>
          </Box>
          <Box marginBottom={1}>
            <Text color="cyan" bold>  Type:     {highlighted.typeLabel}</Text>
          </Box>
          <Box>
            <Text color="green" bold>Press &apos;y&apos; to confirm deletion</Text>
            <Text> | </Text>
            <Text color="red" bold>Press &apos;n&apos; to cancel</Text>
          </Box>
        </Box>
      ) : loading ? (
        <Box>
          <Text>Loading Amazon SES identities...</Text>
        </Box>
      ) : sesIdentities.length === 0 ? (
        <Box>
          <Text dimColor>No Amazon SES identities found in {selectedAccount.region || 'us-east-1'}.</Text>
        </Box>
      ) : (
        <Box flexDirection="column">
          <Box>
            <Text bold>{'  '}{'Type'.padEnd(11)}</Text>
            <Text bold>{'Identity (Domain / Email)'.padEnd(36)}</Text>
            <Text bold>{'Verification'.padEnd(14)}</Text>
            <Text bold>{'DKIM'.padEnd(12)}</Text>
            <Text bold>{'DMARC'.padEnd(12)}</Text>
            <Text bold>Sending</Text>
          </Box>
          {sesIdentities.map((item, idx) => {
            const isSelected = idx === selectedSesIndex;
            const isDomain = item.identityType === 'DOMAIN';
            const typeTag = isDomain ? '[DOMAIN]' : '[EMAIL]';
            const typeColor = isSelected ? 'cyan' : isDomain ? 'yellow' : 'blue';
            const rowColor = isSelected ? 'cyan' : undefined;
            const alreadyPublished =
              typeof item.dnsRecordsPublished === 'boolean'
                ? item.dnsRecordsPublished
                : isDomain
                  ? Boolean(item.dkimRecordsPublished) && Boolean(item.dmarcRecordPublished)
                  : Boolean(item.dmarcRecordPublished);
            const nameWithR53 = item.matchedZoneName
              ? `${item.identityName} ${alreadyPublished ? '[R53 OK]' : '[R53 !]'}`
              : item.identityName;
            const nameDisplay =
              nameWithR53.length > 34
                ? `${nameWithR53.slice(0, 31)}...`
                : nameWithR53;
            const verColor = isSelected
              ? 'cyan'
              : item.verificationStatus === 'SUCCESS'
                ? 'green'
                : item.verificationStatus === 'PENDING'
                  ? 'yellow'
                  : 'red';
            const dkimColor = isSelected
              ? 'cyan'
              : item.dkimStatus === 'SUCCESS'
                ? 'green'
                : item.dkimStatus === 'PENDING'
                  ? 'yellow'
                  : undefined;
            const dmarcText = item.dmarcRecordPublished ? 'Published' : 'Missing';
            const dmarcColor = isSelected
              ? 'cyan'
              : item.dmarcRecordPublished
                ? 'green'
                : 'yellow';

            return (
              <Box key={item.identityName}>
                <Text color={typeColor} bold={isSelected}>
                  {isSelected ? '▸ ' : '  '}
                  {typeTag.padEnd(11)}
                </Text>
                <Text color={rowColor}>{nameDisplay.padEnd(36)}</Text>
                <Text color={verColor}>{(item.verificationStatus || '-').padEnd(14)}</Text>
                <Text color={dkimColor} dimColor={!isSelected && item.dkimStatus === '-'}>
                  {(item.dkimStatus || '-').padEnd(12)}
                </Text>
                <Text color={dmarcColor}>{dmarcText.padEnd(12)}</Text>
                <Text
                  color={isSelected ? 'cyan' : item.sendingEnabled ? 'green' : undefined}
                  dimColor={!isSelected && !item.sendingEnabled}
                >
                  {item.sendingEnabled ? 'Enabled' : 'Disabled'}
                </Text>
              </Box>
            );
          })}
        </Box>
      )}

      {!isModalOpen && !loading && (
        <Box marginTop={1}>
          <Text dimColor>
            {sesIdentities.length > 0
              ? '↑/↓ | e receiving | k keys | r resend | p publish R53 | m publish MX | v/Enter DNS | a add | d del | Esc'
              : 'Press a to add an identity, e for Email Receiving (S3 rules), or Esc to go back'}
          </Text>
        </Box>
      )}
    </Box>
  );
};

export default SesScreen;
