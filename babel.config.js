module.exports = function (api) {
  const isWeb = api.caller((c) => c?.platform === 'web');
  const isDev = api.caller((c) => c?.isDev === true);
  const isMetro = api.caller((c) => c?.bundler === 'metro');
  const isServer = api.caller((c) => c?.isServer === true);

  const plugins = [];
  if (isWeb && isDev && isMetro && !isServer) {
    // Expo inlines process.env.NODE_ENV in production builds, but leaves it as
    // a runtime lookup in dev bundles. MusicKit JS on web requires hiding the
    // Expo `process` global while it loads, configures, and authorizes; inlining
    // NODE_ENV here prevents NativeWind's wrap-jsx and react-native-web from
    // crashing during that window (including user-triggered authorize()).
    plugins.push(function inlineWebDevNodeEnv({ types: t }) {
      return {
        name: 'pacelock-inline-web-dev-node-env',
        visitor: {
          MemberExpression(path) {
            if (
              (t.isAssignmentExpression(path.parent) &&
                path.parent.left === path.node) ||
              t.isUpdateExpression(path.parent) ||
              t.isUnaryExpression(path.parent, { operator: 'delete' })
            ) {
              return;
            }
            if (!path.matchesPattern('process.env.NODE_ENV')) return;
            if (path.scope.hasBinding('process')) return;
            path.replaceWith(t.stringLiteral('development'));
          },
        },
      };
    });
  }

  return {
    presets: [
      ['babel-preset-expo', { jsxImportSource: 'nativewind' }],
      'nativewind/babel',
    ],
    plugins,
  };
};
