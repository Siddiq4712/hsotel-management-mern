import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const { transformSync } = require('@babel/core');

function collectText(node) {
  if (node == null || typeof node === 'boolean') return [];
  if (typeof node === 'string' || typeof node === 'number') return [String(node)];
  if (Array.isArray(node)) return node.flatMap(collectText);
  return collectText(node.props?.children);
}

function findNodes(node, predicate, results = []) {
  if (node == null || typeof node !== 'object') return results;
  if (Array.isArray(node)) {
    for (const item of node) findNodes(item, predicate, results);
    return results;
  }
  if (predicate(node)) results.push(node);
  if (node.props?.children) findNodes(node.props.children, predicate, results);
  return results;
}

function setupPermissionModule() {
  const source = readFileSync(new URL('../src/auth/PermissionContext.js', import.meta.url), 'utf8');
  const code = transformSync(source, {
    configFile: false,
    babelrc: false,
    plugins: [
      require.resolve('@babel/plugin-transform-react-jsx'),
      require.resolve('@babel/plugin-transform-modules-commonjs'),
    ],
  }).code;

  let permissionState = { can: () => true, ready: true, error: '', refresh: () => {} };
  let authState = { user: { role: 'student' }, logout: () => {} };
  const contexts = [];
  const colors = {
    background: '#F3F6FA',
    card: '#FFFFFF',
    border: '#E3E8F0',
    primary: '#285AE8',
    primarySoft: '#EAF1FF',
    primaryTint: '#EAF1FF',
    text: '#172B4D',
    mutedText: '#52647D',
    buttonBackground: '#285AE8',
    buttonText: '#FFFFFF',
  };

  const react = {
    createContext: defaultValue => {
      const ctx = { Provider: 'Provider', defaultValue };
      contexts.push(ctx);
      return ctx;
    },
    createElement: (type, props, ...children) => ({
      type,
      props: { ...props, children: children.length <= 1 ? children[0] : children },
    }),
    useCallback: fn => fn,
    useContext: ctx => (ctx === contexts[0] ? permissionState : null),
    useEffect: () => {},
    useMemo: fn => fn(),
    useRef: initial => ({ current: initial }),
    useState: initial => [initial, () => {}],
  };

  const deps = {
    react,
    'react-native': {
      ActivityIndicator: 'ActivityIndicator',
      AppState: { addEventListener: () => ({ remove: () => {} }), currentState: 'active' },
      DeviceEventEmitter: { addListener: () => ({ remove: () => {} }) },
      StyleSheet: { create: value => value },
      View: 'View',
    },
    '../components/common/Touchable': 'TouchableOpacity',
    '../components/common/ReferenceDesign': { Text: 'Text' },
    '../api/api': { get: async () => ({ data: { data: null } }) },
    '../hooks/useAuth': { useAuth: () => authState },
    // Sign-out goes through the shared confirmation dialog, never straight to logout.
    '../hooks/useConfirmSignOut': { __esModule: true, default: () => () => authState.confirmSignOut?.() },
    '../theme/colors': colors,
    '../theme/typography': { typography: { button: 14 } },
    '../../shared-permissions': { can: () => true },
  };

  const context = {
    exports: {},
    require: name => {
      if (!(name in deps)) throw new Error(`Unexpected dependency: ${name}`);
      return deps[name];
    },
  };
  vm.createContext(context);
  vm.runInContext(code, context);

  return {
    ScreenPermission: context.exports.ScreenPermission,
    colors,
    setPermissionState: next => { permissionState = next; },
    setAuthState: next => { authState = next; },
  };
}

test('ScreenPermission shows opaque centered spinner without sign-out controls while loading', () => {
  const { ScreenPermission, colors, setPermissionState } = setupPermissionModule();
  setPermissionState({ can: () => false, ready: false, error: '', refresh: () => {} });

  const tree = ScreenPermission({ screen: 'dashboard', children: { type: 'Dashboard', props: {} } });
  assert.equal(tree.type, 'View');
  assert.equal(tree.props.style.backgroundColor, colors.background);
  assert.equal(tree.props.style.justifyContent, 'center');
  assert.equal(tree.props.style.alignItems, 'center');
  assert.equal(findNodes(tree, node => node.type === 'ActivityIndicator').length, 1);
  assert.equal(findNodes(tree, node => node.type === 'TouchableOpacity').length, 0);
  const texts = collectText(tree);
  assert.ok(texts.includes('Loading workspace...'));
  assert.ok(!texts.includes('Refresh permissions'));
  assert.ok(!texts.includes('Sign out'));
});

test('ScreenPermission shows styled centered card and actions when permission fetch fails', () => {
  const { ScreenPermission, colors, setPermissionState, setAuthState } = setupPermissionModule();
  let refreshed = 0;
  let loggedOut = 0;
  let confirmations = 0;
  setPermissionState({ can: () => false, ready: false, error: 'Cannot reach the server.', refresh: () => { refreshed++; } });
  setAuthState({ user: { role: 'student' }, logout: () => { loggedOut++; }, confirmSignOut: () => { confirmations++; } });

  const tree = ScreenPermission({ screen: 'dashboard', children: { type: 'Dashboard', props: {} } });
  assert.equal(tree.props.style.backgroundColor, colors.background);
  assert.equal(tree.props.style.justifyContent, 'center');
  assert.equal(tree.props.style.alignItems, 'center');
  const buttons = findNodes(tree, node => node.type === 'TouchableOpacity');
  assert.equal(buttons.length, 2);
  assert.equal(buttons[0].props.style.backgroundColor, colors.buttonBackground);
  assert.equal(buttons[1].props.style.backgroundColor, colors.primarySoft);
  buttons[0].props.onPress();
  buttons[1].props.onPress();
  assert.equal(refreshed, 1);
  assert.equal(confirmations, 1);
  assert.equal(loggedOut, 0);
  const texts = collectText(tree);
  assert.ok(texts.includes('Unable to verify access'));
  assert.ok(texts.includes('Cannot reach the server.'));
});

test('ScreenPermission shows access-denied message when role lacks screen permission', () => {
  const { ScreenPermission, setPermissionState } = setupPermissionModule();
  setPermissionState({ can: () => false, ready: true, error: '', refresh: () => {} });

  const tree = ScreenPermission({ screen: 'dashboard', children: { type: 'Dashboard', props: {} } });
  const texts = collectText(tree);
  assert.ok(texts.includes('Screen unavailable'));
  assert.ok(texts.includes('Your role does not have access to this screen.'));
});

test('ScreenPermission renders children when ready and permitted', () => {
  const { ScreenPermission, setPermissionState } = setupPermissionModule();
  setPermissionState({ can: screen => screen === 'dashboard', ready: true, error: '', refresh: () => {} });

  const child = { type: 'Dashboard', props: {} };
  const tree = ScreenPermission({ screen: 'dashboard', children: child });
  assert.equal(tree.type, 'Provider');
  assert.equal(tree.props.value, 'dashboard');
  assert.equal(tree.props.children, child);
});
