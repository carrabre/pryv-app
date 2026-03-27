const { IOSConfig, createRunOncePlugin, withXcodeProject } = require('@expo/config-plugins');

const IN_APP_PURCHASE_CAPABILITY_KEY = 'com.apple.InAppPurchase';
const PLUGIN_NAME = 'withAppleIapCapability';
const PLUGIN_VERSION = '1.0.0';

function setInAppPurchaseCapability(project, targetId) {
  const projectSection = IOSConfig.XcodeUtils.getProjectSection(project);

  Object.entries(projectSection)
    .filter(IOSConfig.XcodeUtils.isNotComment)
    .forEach(([, item]) => {
      item.attributes = item.attributes || {};
      item.attributes.TargetAttributes = item.attributes.TargetAttributes || {};

      const targetAttributes = item.attributes.TargetAttributes[targetId] || {};
      const systemCapabilities = targetAttributes.SystemCapabilities || {};

      systemCapabilities[IN_APP_PURCHASE_CAPABILITY_KEY] = {
        ...systemCapabilities[IN_APP_PURCHASE_CAPABILITY_KEY],
        enabled: 1,
      };

      item.attributes.TargetAttributes[targetId] = {
        ...targetAttributes,
        SystemCapabilities: systemCapabilities,
      };
    });

  return project;
}

const withAppleIapCapability = (config) =>
  withXcodeProject(config, (config) => {
    const [targetId] = IOSConfig.Target.findFirstNativeTarget(config.modResults);
    config.modResults = setInAppPurchaseCapability(config.modResults, targetId);
    return config;
  });

module.exports = createRunOncePlugin(
  withAppleIapCapability,
  PLUGIN_NAME,
  PLUGIN_VERSION
);
