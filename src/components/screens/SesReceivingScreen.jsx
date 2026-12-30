import React, { useState } from 'react';
import { Box, Text, useInput } from 'ink';
import TextInput from 'ink-text-input';

const CreateRuleSetForm = ({ ruleSetName, setRuleSetName, onSubmit, onCancel }) => {
  useInput((input, key) => {
    if (key.escape) {
      onCancel?.();
    }
  });

  return (
    <Box flexDirection="column" borderStyle="round" borderColor="cyan" padding={1}>
      <Text bold color="cyan">
        Create SES Receipt Rule Set
      </Text>
      <Box marginTop={1}>
        <Box flexShrink={0}>
          <Text color="cyan">Rule Set Name: </Text>
        </Box>
        <TextInput
          value={ruleSetName}
          placeholder="stdweed2b"
          focus={true}
          showCursor
          onChange={setRuleSetName}
          onSubmit={onSubmit}
        />
      </Box>
      <Box marginTop={1}>
        <Text dimColor>
          1-64 chars (a-z, A-Z, 0-9, -, _, .). Press Enter to create, or Esc to cancel
        </Text>
      </Box>
    </Box>
  );
};

const ReceiptRuleForm = ({ mode, ruleSetName, formData, setFormData, onSubmit, onCancel }) => {
  const fields =
    mode === 'edit'
      ? [
          'recipients',
          'bucketName',
          'objectKeyPrefix',
          'tlsPolicy',
          'scanEnabled',
          'encryptMessage',
          'kmsKeyArn',
          'ensureBucketPolicy',
          'forwardEnabled',
          'forwardTo',
          'forwardFrom',
          'forwardSubjectPrefix',
          'forwardDeleteFromS3',
        ]
      : [
          'name',
          'recipients',
          'bucketName',
          'objectKeyPrefix',
          'tlsPolicy',
          'scanEnabled',
          'encryptMessage',
          'kmsKeyArn',
          'ensureBucketPolicy',
          'forwardEnabled',
          'forwardTo',
          'forwardFrom',
          'forwardSubjectPrefix',
          'forwardDeleteFromS3',
        ];
  const [activeIdx, setActiveIdx] = useState(0);

  useInput((input, key) => {
    if (key.escape) {
      onCancel?.();
      return;
    }
    if (key.tab || key.downArrow) {
      setActiveIdx((prev) => (prev + 1) % fields.length);
      return;
    }
    if (key.upArrow) {
      setActiveIdx((prev) => (prev - 1 + fields.length) % fields.length);
    }
  });

  const activeField = fields[activeIdx];
  const handleFieldSubmit = () => {
    if (activeIdx < fields.length - 1) {
      setActiveIdx(activeIdx + 1);
    } else {
      onSubmit?.();
    }
  };

  const setField = (key, val) => setFormData((prev) => ({ ...prev, [key]: val }));

  return (
    <Box flexDirection="column" borderStyle="round" borderColor="cyan" padding={1}>
      <Text bold color="cyan">
        {mode === 'edit'
          ? `Edit Receipt Rule "${formData.name}" (${ruleSetName})`
          : `Add S3 Receipt Rule to "${ruleSetName}"`}
      </Text>

      {mode === 'create' && (
        <Box marginTop={1}>
          <Text color={activeField === 'name' ? 'yellow' : 'cyan'}>
            {activeField === 'name' ? '▸ ' : '  '}Rule Name:          {' '}
          </Text>
          <TextInput
            value={formData.name || ''}
            placeholder="amygdalaai.com"
            focus={activeField === 'name'}
            showCursor
            onChange={(v) => setField('name', v)}
            onSubmit={handleFieldSubmit}
          />
        </Box>
      )}

      <Box marginTop={mode === 'edit' ? 1 : 0}>
        <Text color={activeField === 'recipients' ? 'yellow' : 'cyan'}>
          {activeField === 'recipients' ? '▸ ' : '  '}Recipients (csv):   {' '}
        </Text>
        <TextInput
          value={formData.recipients || ''}
          placeholder="amygdalaai.com (leave blank for all)"
          focus={activeField === 'recipients'}
          showCursor
          onChange={(v) => setField('recipients', v)}
          onSubmit={handleFieldSubmit}
        />
      </Box>

      <Box>
        <Text color={activeField === 'bucketName' ? 'yellow' : 'cyan'}>
          {activeField === 'bucketName' ? '▸ ' : '  '}S3 Bucket:          {' '}
        </Text>
        <TextInput
          value={formData.bucketName || ''}
          placeholder="acme-inbound-mail"
          focus={activeField === 'bucketName'}
          showCursor
          onChange={(v) => setField('bucketName', v)}
          onSubmit={handleFieldSubmit}
        />
      </Box>

      <Box>
        <Text color={activeField === 'objectKeyPrefix' ? 'yellow' : 'cyan'}>
          {activeField === 'objectKeyPrefix' ? '▸ ' : '  '}Key Prefix (opt):   {' '}
        </Text>
        <TextInput
          value={formData.objectKeyPrefix || ''}
          placeholder="amygdalaai.com/"
          focus={activeField === 'objectKeyPrefix'}
          showCursor
          onChange={(v) => setField('objectKeyPrefix', v)}
          onSubmit={handleFieldSubmit}
        />
      </Box>

      <Box>
        <Text color={activeField === 'tlsPolicy' ? 'yellow' : 'cyan'}>
          {activeField === 'tlsPolicy' ? '▸ ' : '  '}TLS (Optional/Req): {' '}
        </Text>
        <TextInput
          value={formData.tlsPolicy || 'Optional'}
          placeholder="Optional or Require"
          focus={activeField === 'tlsPolicy'}
          showCursor
          onChange={(v) => setField('tlsPolicy', v)}
          onSubmit={handleFieldSubmit}
        />
      </Box>

      <Box>
        <Text color={activeField === 'scanEnabled' ? 'yellow' : 'cyan'}>
          {activeField === 'scanEnabled' ? '▸ ' : '  '}Spam/Virus Scan y/n:{' '}
        </Text>
        <TextInput
          value={formData.scanEnabled ?? 'y'}
          placeholder="y or n"
          focus={activeField === 'scanEnabled'}
          showCursor
          onChange={(v) => setField('scanEnabled', v)}
          onSubmit={handleFieldSubmit}
        />
      </Box>

      <Box>
        <Text color={activeField === 'encryptMessage' ? 'yellow' : 'cyan'}>
          {activeField === 'encryptMessage' ? '▸ ' : '  '}KMS Encrypt y/n:    {' '}
        </Text>
        <TextInput
          value={formData.encryptMessage ?? 'n'}
          placeholder="y or n"
          focus={activeField === 'encryptMessage'}
          showCursor
          onChange={(v) => setField('encryptMessage', v)}
          onSubmit={handleFieldSubmit}
        />
      </Box>

      <Box>
        <Text color={activeField === 'kmsKeyArn' ? 'yellow' : 'cyan'}>
          {activeField === 'kmsKeyArn' ? '▸ ' : '  '}KMS Key ARN (opt):  {' '}
        </Text>
        <TextInput
          value={formData.kmsKeyArn || ''}
          placeholder="blank for alias/aws/ses"
          focus={activeField === 'kmsKeyArn'}
          showCursor
          onChange={(v) => setField('kmsKeyArn', v)}
          onSubmit={handleFieldSubmit}
        />
      </Box>

      <Box>
        <Text color={activeField === 'ensureBucketPolicy' ? 'yellow' : 'cyan'}>
          {activeField === 'ensureBucketPolicy' ? '▸ ' : '  '}Apply S3 Policy y/n:{' '}
        </Text>
        <TextInput
          value={formData.ensureBucketPolicy ?? 'y'}
          placeholder="y or n"
          focus={activeField === 'ensureBucketPolicy'}
          showCursor
          onChange={(v) => setField('ensureBucketPolicy', v)}
          onSubmit={handleFieldSubmit}
        />
      </Box>

      <Box>
        <Text color={activeField === 'forwardEnabled' ? 'yellow' : 'cyan'}>
          {activeField === 'forwardEnabled' ? '▸ ' : '  '}Forward Mail y/n:   {' '}
        </Text>
        <TextInput
          value={formData.forwardEnabled ?? 'n'}
          placeholder="y or n (auto Lambda)"
          focus={activeField === 'forwardEnabled'}
          showCursor
          onChange={(v) => setField('forwardEnabled', v)}
          onSubmit={handleFieldSubmit}
        />
      </Box>

      <Box>
        <Text color={activeField === 'forwardTo' ? 'yellow' : 'cyan'}>
          {activeField === 'forwardTo' ? '▸ ' : '  '}Forward To (csv):   {' '}
        </Text>
        <TextInput
          value={formData.forwardTo || ''}
          placeholder="you@gmail.com, team@outlook.com"
          focus={activeField === 'forwardTo'}
          showCursor
          onChange={(v) => setField('forwardTo', v)}
          onSubmit={handleFieldSubmit}
        />
      </Box>

      <Box>
        <Text color={activeField === 'forwardFrom' ? 'yellow' : 'cyan'}>
          {activeField === 'forwardFrom' ? '▸ ' : '  '}SES From Address:   {' '}
        </Text>
        <TextInput
          value={formData.forwardFrom || ''}
          placeholder="forward@example.com (verified SES)"
          focus={activeField === 'forwardFrom'}
          showCursor
          onChange={(v) => setField('forwardFrom', v)}
          onSubmit={handleFieldSubmit}
        />
      </Box>

      <Box>
        <Text color={activeField === 'forwardSubjectPrefix' ? 'yellow' : 'cyan'}>
          {activeField === 'forwardSubjectPrefix' ? '▸ ' : '  '}Subj Prefix (opt):  {' '}
        </Text>
        <TextInput
          value={formData.forwardSubjectPrefix || ''}
          placeholder="[Fwd]"
          focus={activeField === 'forwardSubjectPrefix'}
          showCursor
          onChange={(v) => setField('forwardSubjectPrefix', v)}
          onSubmit={handleFieldSubmit}
        />
      </Box>

      <Box>
        <Text color={activeField === 'forwardDeleteFromS3' ? 'yellow' : 'cyan'}>
          {activeField === 'forwardDeleteFromS3' ? '▸ ' : '  '}Delete S3 after y/n:{' '}
        </Text>
        <TextInput
          value={formData.forwardDeleteFromS3 ?? 'y'}
          placeholder="y or n"
          focus={activeField === 'forwardDeleteFromS3'}
          showCursor
          onChange={(v) => setField('forwardDeleteFromS3', v)}
          onSubmit={handleFieldSubmit}
        />
      </Box>

      <Box marginTop={1}>
        <Text dimColor>
          Tab/↑/↓ switch field, Enter next/submit, Esc cancel
        </Text>
      </Box>
    </Box>
  );
};

const SesReceivingScreen = ({
  selectedAccount,
  ruleSets = [],
  selectedRuleSet = null,
  receiptRules = [],
  loading,
  selectedReceivingIndex = 0,
  showReceivingRuleForm,
  receivingRuleFormMode,
  receivingRuleFormData,
  setReceivingRuleFormData,
  submitReceivingRule,
  cancelReceivingRule,
  showCreateRuleSetForm,
  newRuleSetName,
  setNewRuleSetName,
  submitCreateRuleSet,
  cancelCreateRuleSet,
  showDeleteConfirm,
  statusMessage,
}) => {
  const highlighted = receiptRules[selectedReceivingIndex];
  const isModalOpen = showReceivingRuleForm || showCreateRuleSetForm || showDeleteConfirm;
  const enabledCount = receiptRules.filter((r) => r.enabled).length;

  return (
    <Box flexDirection="column" marginBottom={1}>
      <Box marginBottom={1}>
        <Text color="green">
          ✓ Using account: {selectedAccount.name} ({selectedAccount.profile}) — Region:{' '}
          {selectedAccount.region || 'us-east-1'}
        </Text>
      </Box>

      <Box marginBottom={1}>
        {selectedRuleSet ? (
          <Text>
            <Text bold color="yellow">
              Rule Set: {selectedRuleSet.name}
            </Text>{' '}
            <Text color={selectedRuleSet.isActive ? 'green' : 'gray'} bold>
              [{selectedRuleSet.isActive ? 'ACTIVE' : 'INACTIVE'}]
            </Text>
            <Text dimColor>   |   </Text>
            <Text color="cyan">Rule Sets: {ruleSets.length}</Text>
            <Text dimColor>   |   </Text>
            <Text bold>
              Rules: {receiptRules.length} ({enabledCount} enabled)
            </Text>
          </Text>
        ) : (
          <Text color="yellow">
            No SES receipt rule sets found. Press &apos;c&apos; to create one.
          </Text>
        )}
      </Box>

      {statusMessage && !isModalOpen && (
        <Box marginBottom={1}>
          <Text color="green">✓ {statusMessage}</Text>
        </Box>
      )}

      {showReceivingRuleForm && receivingRuleFormData ? (
        <ReceiptRuleForm
          mode={receivingRuleFormMode}
          ruleSetName={selectedRuleSet?.name || ''}
          formData={receivingRuleFormData}
          setFormData={setReceivingRuleFormData}
          onSubmit={submitReceivingRule}
          onCancel={cancelReceivingRule}
        />
      ) : showCreateRuleSetForm ? (
        <CreateRuleSetForm
          ruleSetName={newRuleSetName}
          setRuleSetName={setNewRuleSetName}
          onSubmit={submitCreateRuleSet}
          onCancel={cancelCreateRuleSet}
        />
      ) : showDeleteConfirm && highlighted ? (
        <Box flexDirection="column">
          <Box marginBottom={1}>
            <Text color="yellow" bold>
              Delete SES Receipt Rule Confirmation
            </Text>
          </Box>
          <Box marginBottom={1}>
            <Text>
              Delete receipt rule <Text color="cyan" bold>{highlighted.name}</Text> from rule set{' '}
              <Text color="cyan" bold>{selectedRuleSet?.name}</Text>?
            </Text>
          </Box>
          <Box>
            <Text color="green" bold>
              Press &apos;y&apos; to confirm deletion
            </Text>
            <Text> | </Text>
            <Text color="red" bold>
              Press &apos;n&apos; to cancel
            </Text>
          </Box>
        </Box>
      ) : loading ? (
        <Box>
          <Text>Loading Amazon SES receipt rules...</Text>
        </Box>
      ) : !selectedRuleSet ? (
        <Box>
          <Text dimColor>Create a receipt rule set (&apos;c&apos;) to route inbound emails to S3.</Text>
        </Box>
      ) : receiptRules.length === 0 ? (
        <Box>
          <Text dimColor>
            No receipt rules in &quot;{selectedRuleSet.name}&quot;. Press &apos;a&apos; to add an S3 delivery rule.
          </Text>
        </Box>
      ) : (
        <Box flexDirection="column">
          <Box>
            <Text bold>{'  '}{'#'.padEnd(4)}</Text>
            <Text bold>{'Rule Name'.padEnd(22)}</Text>
            <Text bold>{'Status'.padEnd(10)}</Text>
            <Text bold>{'Recipients'.padEnd(24)}</Text>
            <Text bold>{'S3 / Forward Destination'.padEnd(38)}</Text>
            <Text bold>{'TLS'.padEnd(10)}</Text>
            <Text bold>Scan</Text>
          </Box>
          {receiptRules.map((rule, idx) => {
            const isSelected = idx === selectedReceivingIndex;
            const rowColor = isSelected ? 'cyan' : undefined;
            const recText =
              rule.recipients && rule.recipients.length > 0 ? rule.recipients.join(', ') : '(All)';
            const recDisplay = recText.length > 22 ? `${recText.slice(0, 19)}...` : recText;
            const s3 = rule.s3Action;
            const fwd = rule.forwardAction;
            const s3Raw = s3
              ? `${s3.bucketName}${s3.objectKeyPrefix ? '/' + s3.objectKeyPrefix : ''}${s3.kmsKeyArn ? ' [KMS]' : ''}`
              : (rule.otherActionTypes || []).join(', ') || '-';
            const s3Display = s3Raw.length > 36 ? `${s3Raw.slice(0, 33)}...` : s3Raw;
            const nameDisplay =
              rule.name.length > 20 ? `${rule.name.slice(0, 17)}...` : rule.name;

            return (
              <Box key={rule.name} flexDirection="column">
                <Box>
                  <Text color={rowColor} bold={isSelected}>
                    {isSelected ? '▸ ' : '  '}
                    {String(idx + 1).padEnd(4)}
                  </Text>
                  <Text color={rowColor} bold={isSelected}>
                    {nameDisplay.padEnd(22)}
                  </Text>
                  <Text color={isSelected ? 'cyan' : rule.enabled ? 'green' : 'yellow'}>
                    {(rule.enabled ? 'Enabled' : 'Disabled').padEnd(10)}
                  </Text>
                  <Text color={rowColor}>{recDisplay.padEnd(24)}</Text>
                  <Text color={isSelected ? 'cyan' : 'blue'}>{s3Display.padEnd(38)}</Text>
                  <Text color={rowColor}>{(rule.tlsPolicy || 'Optional').padEnd(10)}</Text>
                  <Text color={isSelected ? 'cyan' : rule.scanEnabled ? 'green' : 'gray'}>
                    {rule.scanEnabled ? 'On' : 'Off'}
                  </Text>
                </Box>
                {fwd && (
                  <Box>
                    <Text>
                      <Text dimColor>{'      ↳ '}</Text>
                      <Text color="green">
                        Forward →{' '}
                        {fwd.forwardTo && fwd.forwardTo.length > 0
                          ? fwd.forwardTo.join(', ')
                          : fwd.functionName}
                      </Text>
                      {fwd.forwardFrom ? <Text dimColor> (from {fwd.forwardFrom})</Text> : null}
                      {fwd.subjectPrefix ? <Text color="yellow"> {fwd.subjectPrefix}</Text> : null}
                      {fwd.deleteAfterForward ? <Text dimColor> [auto-del S3]</Text> : null}
                      {fwd.runtimeOutdated && fwd.runtime ? (
                        <Text color="yellow"> [{fwd.runtime} → u:nodejs26.x]</Text>
                      ) : fwd.runtime ? (
                        <Text dimColor> [{fwd.runtime}]</Text>
                      ) : null}
                    </Text>
                  </Box>
                )}
              </Box>
            );
          })}
        </Box>
      )}

      {!isModalOpen && !loading && (
        <Box marginTop={1}>
          <Text dimColor>
            ↑/↓ navigate | a add rule | e/Enter edit | t toggle | u upgrade Lambda | [/] reorder | b S3 policy | s switch set | c new set | x activate set | d delete | Esc back
          </Text>
        </Box>
      )}
    </Box>
  );
};

export default SesReceivingScreen;
