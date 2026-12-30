import { useInput } from 'ink';

const LIST_SCREENS = ['records', 'rules', 'manage-accounts', 's3-buckets', 's3-objects', 's3-keys', 'ses-identities', 'ses-keys', 'ses-receiving', 'ec2-instances', 'iot-webhooks', 'iot-keys', 'cost', 'domain-tester', 'notifications'];

/**
 * Custom hook for handling global keyboard navigation
 * @param {Object} navigationState - The navigation and UI state
 * @param {Object} navigationActions - Functions to perform navigation actions
 */
export const useKeyboardNavigation = (navigationState, navigationActions) => {
  const {
    screen,
    showAddRecord,
    showDeleteConfirm,
    records,
    selectedRecordIndex,
  } = navigationState;

  const {
    handleDeleteConfirm,
    handleDeleteCancel,
    handleAddRecord,
    handleEditItem,
    handleSelectItem,
    handleDownloadItem,
    handleManageKeys,
    handleToggleBucketCors,
    handleRecreateKey,
    handlePublishSesDkim,
    handlePublishSesMx,
    handleViewSesDkim,
    handleResendSesVerification,
    handleManageSesKeys,
    handleTestSesSmtp,
    handleOpenSesReceiving,
    handleToggleSesRule,
    handleUpgradeSesForwarder,
    handleMoveSesRuleUp,
    handleMoveSesRuleDown,
    handleEnsureSesBucketPolicy,
    handleSwitchSesRuleSet,
    handleCreateSesRuleSet,
    handleActivateSesRuleSet,
    handleToggleEc2Lock,
    handleRebootEc2Instance,
    handleStartStopEc2Instance,
    handleViewEc2Details,
    handleAllocateEip,
    handleAssociateEip,
    handleEditEipPtr,
    handleDisassociateEip,
    handleReleaseEip,
    handleTabEc2Section,
    handleManageIotKeys,
    handleRotateIotSecret,
    handleTestIotWebhook,
    handleDecommissionIotWarning,
    handleCostTabSwitch,
    handleCostCyclePeriod,
    handleCostCycleGroupBy,
    handleCostRefresh,
    handleCostSelectRow,
    handleCostDownloadInvoice,
    handleDomainTabSwitch,
    handleDomainOpenSearch,
    handleDomainToggleOnlyAvail,
    handleDomainOpenBuy,
    handleDomainRefresh,
    handleNotificationsOpenDetail,
    handleNotificationsCycleFilter,
    handleNotificationsRefresh,
    handleDeleteRecord,
    handleUpArrow,
    handleDownArrow,
    handleEscape,
    exit,
  } = navigationActions;

  useInput((input, key) => {
    // When add/edit form is active, only handle escape
    if (showAddRecord) {
      if (input === 'escape' || key.escape) {
        handleEscape();
      }
      return;
    }

    // Handle delete confirmation
    if (showDeleteConfirm) {
      if (input === 'y' || input === 'Y') {
        handleDeleteConfirm();
      } else if (input === 'n' || input === 'N' || input === 'escape' || key.escape) {
        handleDeleteCancel();
      }
      return;
    }

    // Handle 'a' to add a rule, AWS account, S3 bucket, SES identity, or SES SMTP sender key
    if (
      input === 'a' &&
      (screen === 'rules' || screen === 'manage-accounts' || screen === 's3-buckets' || screen === 'ses-identities' || screen === 'ses-keys' || screen === 'iot-webhooks' || screen === 'iot-keys') &&
      !showAddRecord
    ) {
      handleAddRecord();
      return;
    }

    // Handle 'k' to manage IAM keys for selected S3 bucket
    if (
      input === 'k' &&
      ((screen === 's3-buckets' && records.length > 0) || screen === 's3-objects') &&
      !showAddRecord
    ) {
      handleManageKeys?.();
      return;
    }

    // Handle 'c' to toggle browser CORS for selected/current S3 bucket
    if (
      input === 'c' &&
      ((screen === 's3-buckets' && records.length > 0) || screen === 's3-objects') &&
      !showAddRecord
    ) {
      handleToggleBucketCors?.();
      return;
    }

    // Handle 'w' (create write key) and 'n'/'a' (add read key) on S3 keys screen
    if (screen === 's3-keys' && !showAddRecord) {
      if (input === 'w') {
        handleAddRecord('put-only');
        return;
      }
      if (input === 'n' || input === 'a') {
        handleAddRecord('read-only');
        return;
      }
      if (input === 'r' && records.length > 0) {
        handleRecreateKey?.();
        return;
      }
    }

    // Handle 'e' to open Amazon SES Email Receiving (S3 delivery rules)
    if (screen === 'ses-identities' && !showAddRecord && input === 'e') {
      handleOpenSesReceiving?.();
      return;
    }

    // Handle 'k' (manage SMTP sender keys), 'r' (resend verification email), 'p' (publish DKIM/DMARC), 'm' (publish inbound MX), and 'v'/Enter (view DNS records) on SES screen
    if (screen === 'ses-identities' && !showAddRecord && records.length > 0) {
      if (input === 'k') {
        handleManageSesKeys?.();
        return;
      }
      if (input === 'r') {
        handleResendSesVerification?.();
        return;
      }
      if (input === 'p') {
        handlePublishSesDkim?.();
        return;
      }
      if (input === 'm') {
        handlePublishSesMx?.();
        return;
      }
      if (input === 'v' || key.return) {
        handleViewSesDkim?.();
        return;
      }
    }

    // Handle SES Email Receiving screen keys
    if (screen === 'ses-receiving' && !showAddRecord) {
      if (input === 'a') {
        handleAddRecord();
        return;
      }
      if ((input === 'e' || key.return) && records.length > 0) {
        handleEditItem?.();
        return;
      }
      if (input === 't' && records.length > 0) {
        handleToggleSesRule?.();
        return;
      }
      if (input === 'u' && records.length > 0) {
        handleUpgradeSesForwarder?.();
        return;
      }
      if (input === '[' && records.length > 0) {
        handleMoveSesRuleUp?.();
        return;
      }
      if (input === ']' && records.length > 0) {
        handleMoveSesRuleDown?.();
        return;
      }
      if (input === 'b' && records.length > 0) {
        handleEnsureSesBucketPolicy?.();
        return;
      }
      if (input === 's') {
        handleSwitchSesRuleSet?.();
        return;
      }
      if (input === 'c') {
        handleCreateSesRuleSet?.();
        return;
      }
      if (input === 'x') {
        handleActivateSesRuleSet?.();
        return;
      }
    }

    // Handle 'n' (add key), 't' (test SMTP send), 'r' (recreate key) on SES sender keys screen
    if (screen === 'ses-keys' && !showAddRecord) {
      if (input === 'n') {
        handleAddRecord();
        return;
      }
      if (input === 't') {
        handleTestSesSmtp?.();
        return;
      }
      if (input === 'r' && records.length > 0) {
        handleRecreateKey?.();
        return;
      }
    }

    // Handle IoT Webhooks screen keys
    if (screen === 'iot-webhooks' && !showAddRecord) {
      if ((input === 'k' || key.return) && records.length > 0) {
        handleManageIotKeys?.();
        return;
      }
      if (input === 'r' && records.length > 0) {
        handleRotateIotSecret?.();
        return;
      }
      if (input === 't' && records.length > 0) {
        handleTestIotWebhook?.();
        return;
      }
      if (input === 'x') {
        handleDecommissionIotWarning?.();
        return;
      }
    }

    // Handle IoT Device Keys screen keys
    if (screen === 'iot-keys' && !showAddRecord) {
      if (input === 'n') {
        handleAddRecord();
        return;
      }
      if (input === 't') {
        handleTestIotWebhook?.();
        return;
      }
      if (input === 'r' && records.length > 0) {
        handleRecreateKey?.();
        return;
      }
    }

    // Handle AWS Cost & Invoices screen keys
    if (screen === 'cost' && !showAddRecord) {
      if (key.tab) {
        handleCostTabSwitch?.();
        return;
      }
      if (input === 'p') {
        handleCostCyclePeriod?.();
        return;
      }
      if (input === 'g') {
        handleCostCycleGroupBy?.();
        return;
      }
      if (input === 'r') {
        handleCostRefresh?.();
        return;
      }
      if (key.return && records.length > 0) {
        handleCostSelectRow?.();
        return;
      }
      if (input === 'd' && records.length > 0) {
        handleCostDownloadInvoice?.();
        return;
      }
    }

    // Handle Domain Tester & Registrar screen keys
    if (screen === 'domain-tester' && !showAddRecord) {
      if (key.tab) {
        handleDomainTabSwitch?.();
        return;
      }
      if (input === 's' || input === '/') {
        handleDomainOpenSearch?.();
        return;
      }
      if (input === 'o') {
        handleDomainToggleOnlyAvail?.();
        return;
      }
      if (input === 'b' && records.length > 0) {
        handleDomainOpenBuy?.();
        return;
      }
      if (input === 'r') {
        handleDomainRefresh?.();
        return;
      }
    }

    // Handle EC2 Instances & Elastic IPs screen keys
    if (screen === 'ec2-instances' && !showAddRecord) {
      if (key.tab) {
        handleTabEc2Section?.();
        return;
      }
      if (input === 'l' && records.length > 0) {
        handleToggleEc2Lock?.();
        return;
      }
      if (input === 'r' && records.length > 0) {
        handleRebootEc2Instance?.();
        return;
      }
      if (input === 's' && records.length > 0) {
        handleStartStopEc2Instance?.();
        return;
      }
      if ((input === 'v' || key.return) && records.length > 0) {
        handleViewEc2Details?.();
        return;
      }
      if (input === 'n') {
        handleAllocateEip?.();
        return;
      }
      if (input === 'a' && records.length > 0) {
        handleAssociateEip?.();
        return;
      }
      if (input === 'p' && records.length > 0) {
        handleEditEipPtr?.();
        return;
      }
      if (input === 'u' && records.length > 0) {
        handleDisassociateEip?.();
        return;
      }
      if (input === 'd' && records.length > 0) {
        handleReleaseEip?.();
        return;
      }
    }

    // Handle 'u' to upload an object (S3 objects screen)
    if (input === 'u' && screen === 's3-objects' && !showAddRecord) {
      handleAddRecord('upload');
      return;
    }

    // Handle 'g' to download selected object (S3 objects screen)
    if (input === 'g' && screen === 's3-objects' && !showAddRecord && records.length > 0) {
      handleDownloadItem?.();
      return;
    }

    // Handle 'e' or Enter to edit selected AWS account
    if ((input === 'e' || key.return) && screen === 'manage-accounts' && !showAddRecord && records.length > 0) {
      handleEditItem?.();
      return;
    }

    // Handle Enter to open selected S3 bucket or folder
    if (key.return && (screen === 's3-buckets' || screen === 's3-objects') && !showAddRecord && records.length > 0) {
      handleSelectItem?.();
      return;
    }

    // Handle record type shortcuts to add a new record (Route53 records screen)
    if (screen === 'records' && !showAddRecord) {
      const recordTypeMap = {
        'a': 'A',
        'A': 'AAAA',
        'c': 'CNAME',
        'C': 'CAA',
        'h': 'HTTPS',
        'm': 'MX',
        't': 'TXT',
        'n': 'NS',
      };

      if (recordTypeMap[input]) {
        handleAddRecord(recordTypeMap[input]);
        return;
      }
    }

    // Handle AWS Account Notifications screen keys
    if (screen === 'notifications' && !showAddRecord) {
      if (key.return && records.length > 0) {
        handleNotificationsOpenDetail?.();
        return;
      }
      if (input === 'f' || key.tab) {
        handleNotificationsCycleFilter?.();
        return;
      }
      if (input === 'r') {
        handleNotificationsRefresh?.();
        return;
      }
    }

    // Handle 'd' to delete on list screens (cost, domain-tester, notifications handle 'd' themselves)
    if (input === 'd' && LIST_SCREENS.includes(screen) && screen !== 'cost' && screen !== 'domain-tester' && screen !== 'notifications' && !showAddRecord && records.length > 0) {
      handleDeleteRecord();
      return;
    }

    // Handle arrow keys for item selection on list screens
    if (LIST_SCREENS.includes(screen) && !showAddRecord && records.length > 0) {
      if (key.upArrow) {
        handleUpArrow();
      } else if (key.downArrow) {
        handleDownArrow();
      }
    }

    // Handle escape to go back
    if (input === 'escape' || key.escape) {
      if (
        LIST_SCREENS.includes(screen) ||
        screen === 'zone' ||
        screen === 'sg' ||
        screen === 'account'
      ) {
        handleEscape();
      } else if (screen === 'resource') {
        // Exit the application when pressing escape on the resource screen
        exit();
      }
    }
  });
};
