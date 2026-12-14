import { statusTone } from '../src/theme/status.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const { transformSync } = require('@babel/core');
const colors = require('../src/theme/colors');

function flattenStyle(style) {
  if (!style) return {};
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flattenStyle));
  return typeof style === 'object' ? style : {};
}

function loadStatusBadge() {
  const source = readFileSync(new URL('../src/components/common/StatusBadge.js', import.meta.url), 'utf8');
  const code = transformSync(source, {
    configFile: false,
    babelrc: false,
    plugins: ['@babel/plugin-transform-react-jsx', '@babel/plugin-transform-modules-commonjs'],
  }).code;

  const react = {
    createElement: (type, props, ...children) => ({
      type,
      props: { ...props, children: children.length <= 1 ? children[0] : children },
    }),
  };

  const IconStub = name => function StubIcon(props) {
    return { type: name, props };
  };

  const deps = {
    react,
    'react-native': { View: 'View', StyleSheet: { create: v => v } },
    './ReferenceDesign': { Text: 'Text' },
    '../../theme/colors': colors,
    '../../theme/status': {statusTone},
    'lucide-react-native': {
      CheckCircle: IconStub('CheckCircle'),
      Clock: IconStub('Clock'),
      XCircle: IconStub('XCircle'),
      AlertTriangle: IconStub('AlertTriangle'),
    },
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
  return context.exports.default;
}

test('theme colors match the standardized light slate, navy and primary blue palette', () => {
  assert.equal(colors.primary, '#285AE8');
  assert.equal(colors.buttonBackground, '#285AE8');
  assert.equal(colors.buttonFocus, '#285AE8');
  assert.equal(colors.primarySoft, '#EAF1FF');
  assert.equal(colors.background, '#F3F6FA');
  assert.equal(colors.card, '#FFFFFF');
  assert.equal(colors.text, '#172B4D');
  assert.equal(colors.mutedText, '#52647D');
  assert.equal(colors.border, '#E3E8F0');
  assert.equal(colors.borderStrong, '#75859A');

  assert.equal(colors.warning, '#854D0E');
  assert.equal(colors.warningSoft, '#FEF3C7');
  assert.equal(colors.success, '#166534');
  assert.equal(colors.successSoft, '#DCFCE7');
  assert.equal(colors.danger, '#B91C1C');
  assert.equal(colors.dangerSoft, '#FEE2E2');
  assert.equal(colors.offline, '#52647D');
  assert.equal(colors.offlineSoft, '#F3F6FA');
});

test('StatusBadge uses dark labels on light tints and pairs every status with an icon and label', () => {
  const StatusBadge = loadStatusBadge();

  const cases = [
    ['complaint', 'submitted', '#FEF3C7', '#854D0E', 'Submitted'],
    ['complaint', 'in_progress', '#EAF1FF', '#285AE8', 'In Progress'],
    ['complaint', 'resolved', '#DCFCE7', '#166534', 'Resolved'],
    ['complaint', 'closed', '#F3F6FA', '#52647D', 'Closed'],
    ['bill', 'overdue', '#FEE2E2', '#B91C1C', 'Overdue'],
    ['leave', 'unknown_status', '#F3F6FA', '#52647D', 'Unknown'],
  ];

  for (const [type, status, expectedBg, expectedText, expectedLabel] of cases) {
    const tree = StatusBadge({ type, status });
    const badgeStyle = flattenStyle(tree.props.style);
    assert.equal(badgeStyle.backgroundColor, expectedBg);

    const children = Array.isArray(tree.props.children) ? tree.props.children : [tree.props.children];
    const iconWrapper = children.find(c => c?.type === 'View');
    const labelNode = children.find(c => c?.type === 'Text');
    assert.ok(iconWrapper, `Expected icon wrapper for ${type}:${status}`);
    assert.ok(labelNode, `Expected text label for ${type}:${status}`);
    assert.equal(labelNode.props.children, expectedLabel);
    assert.equal(flattenStyle(labelNode.props.style).color, expectedText);
  }
});
