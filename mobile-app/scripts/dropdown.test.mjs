import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const { transformSync } = require('@babel/core');
const colors = require('../src/theme/colors');

test('Mobile selectors use the shared Dropdown instead of native picker imports', () => {
  const root = new URL('../src/', import.meta.url);
  const offenders = readdirSync(root, { recursive: true })
    .filter(path => /\.[jt]sx?$/.test(path))
    .filter(path => /['"]@react-native-picker\/picker['"]/.test(readFileSync(new URL(path, root), 'utf8')));
  assert.deepEqual(offenders, [], 'Use components/common/Dropdown for option lists: ' + offenders.join(', '));
});

function flattenStyle(style) {
  if (!style) return {};
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flattenStyle));
  return typeof style === 'object' ? style : {};
}

function loadModule(relativePath, deps) {
  const source = readFileSync(new URL(relativePath, import.meta.url), 'utf8');
  const code = transformSync(source, {
    configFile: false,
    babelrc: false,
    plugins: [
      require.resolve('@babel/plugin-transform-react-jsx'),
      require.resolve('@babel/plugin-transform-modules-commonjs'),
    ],
  }).code;
  const context = {
    exports: {},
    module: { exports: {} },
    require: name => {
      if (!(name in deps)) throw new Error(`Unexpected dependency: ${name}`);
      return deps[name];
    },
  };
  context.module.exports = context.exports;
  vm.createContext(context);
  vm.runInContext(code, context);
  return context.module.exports;
}

function findNodes(node, predicate, results = []) {
  if (!node || typeof node !== 'object') return results;
  if (Array.isArray(node)) {
    for (const child of node) findNodes(child, predicate, results);
    return results;
  }
  if (predicate(node)) results.push(node);
  if (node.props?.children) findNodes(node.props.children, predicate, results);
  return results;
}

function createHarness({ initialOpen = false } = {}) {
  let openState = initialOpen;
  let dismissed = 0;
  const Fragment = Symbol('Fragment');
  const react = {
    Fragment,
    forwardRef: fn => fn,
    useState: init => [openState, next => {
      openState = typeof next === 'function' ? next(openState) : next;
    }],
    createElement: (type, props, ...children) => ({
      type,
      props: { ...props, children: children.length <= 1 ? children[0] : children },
    }),
    isValidElement: el => Boolean(el && typeof el === 'object' && 'type' in el),
    Children: {
      forEach: (children, fn) => {
        const list = Array.isArray(children) ? children.flat(Infinity) : [children];
        list.forEach(item => { if (item != null && item !== false) fn(item); });
      },
    },
  };

  const DropdownMod = loadModule('../src/components/common/Dropdown.js', {
    react,
    'react-native': {
      Keyboard: { dismiss: () => { dismissed++; } },
      ScrollView: 'ScrollView',
      StyleSheet: { create: v => v, flatten: flattenStyle },
      View: 'View',
    },
    nativewind: { styled: v => v },
    'lucide-react-native': {
      Check: 'Check',
      ChevronDown: 'ChevronDown',
      ChevronUp: 'ChevronUp',
    },
    './Touchable': 'Touchable',
    './ReferenceDesign': { Text: 'Text' },
    '../../theme/colors': colors,
    '../../theme/typography': { typography: { body: 14 } },
  });
  const Dropdown = DropdownMod.default;

  const PickerMod = loadModule('../src/components/common/Picker.js', {
    react,
    'react-native': { StyleSheet: { flatten: flattenStyle } },
    nativewind: { styled: v => v },
    './Dropdown': Dropdown,
  });

  return {
    Dropdown,
    Picker: PickerMod.Picker,
    Fragment,
    getOpen: () => openState,
    getDismissed: () => dismissed,
    react,
  };
}

test('Dropdown opens inline below trigger with primary blue border and no Modal popup', () => {
  const options = [
    { value: 'maintenance', label: 'Room & Maintenance' },
    { value: 'cleanliness', label: 'Cleanliness' },
    { value: 'food', label: 'Food & Dining' },
  ];

  const closedHarness = createHarness({ initialOpen: false });
  const closedTree = closedHarness.Dropdown({
    value: '',
    placeholder: 'Select Category',
    options,
    onChange: () => {},
  });

  assert.equal(findNodes(closedTree, n => n.type === 'Modal').length, 0);
  assert.equal(findNodes(closedTree, n => n.type === 'ScrollView').length, 0);
  const closedChevron = findNodes(closedTree, n => n.type === 'ChevronDown');
  assert.equal(closedChevron.length, 1);

  const openHarness = createHarness({ initialOpen: true });
  let selected = null;
  const openTree = openHarness.Dropdown({
    value: '',
    placeholder: 'Select Category',
    options,
    onChange: val => { selected = val; },
  });

  assert.equal(findNodes(openTree, n => n.type === 'Modal').length, 0);
  assert.equal(findNodes(openTree, n => n.type === 'ScrollView').length, 1);
  assert.equal(findNodes(openTree, n => n.type === 'ChevronUp').length, 1);

  const touchables = findNodes(openTree, n => n.type === 'Touchable');
  assert.equal(touchables.length, 4); // 1 trigger + 3 options
  const triggerStyle = flattenStyle(touchables[0].props.style);
  assert.equal(triggerStyle.borderColor, colors.primary);

  // Select second option ("Cleanliness")
  touchables[2].props.onPress();
  assert.equal(selected, 'cleanliness');
  assert.equal(openHarness.getOpen(), false);
});

test('Picker extracts Picker.Item options, uses empty item as placeholder, and excludes it from menu', () => {
  const h = createHarness({ initialOpen: true });
  const items = [
    h.react.createElement(h.Picker.Item, { label: 'Select Category', value: '' }),
    h.react.createElement(h.Picker.Item, { label: 'Room & Maintenance', value: 'maintenance' }),
    h.react.createElement(h.Picker.Item, { label: 'Other', value: 'other' }),
  ];

  let changed = null;
  const tree = h.Picker({
    selectedValue: '',
    onValueChange: v => { changed = v; },
    style: { height: 48, overflow: 'hidden', borderWidth: 1, marginBottom: 12 },
    children: items,
  });

  assert.equal(tree.type, h.Dropdown);
  assert.equal(tree.props.placeholder, 'Select Category');
  assert.equal(
    JSON.stringify(tree.props.options.map(o => [o.value, o.label])),
    JSON.stringify([['maintenance', 'Room & Maintenance'], ['other', 'Other']])
  );
  // Strips fixed height / overflow / border styles from outer wrapper
  assert.equal(tree.props.style.height, undefined);
  assert.equal(tree.props.style.overflow, undefined);
  assert.equal(tree.props.style.marginBottom, 12);

  tree.props.onChange('other');
  assert.equal(changed, 'other');
});
