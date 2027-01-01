import assert from 'node:assert/strict';
import test from 'node:test';
import { getWindowChromeConfig } from './windowChrome';

test('Linux Electron uses native OS frame and hides custom window controls', () => {
  const cfg = getWindowChromeConfig('linux', true);
  assert.equal(cfg.useNativeFrame, true);
  assert.equal(cfg.titleBarStyle, 'default');
  assert.equal(cfg.showCustomWindowControls, false);
  assert.equal(cfg.showPinButton, true);
  assert.equal(cfg.enableDragRegion, false);
  assert.equal(cfg.reserveMacTrafficLightInset, false);
});

test('macOS Electron uses hiddenInset traffic lights without duplicate custom buttons', () => {
  const cfg = getWindowChromeConfig('darwin', true);
  assert.equal(cfg.useNativeFrame, false);
  assert.equal(cfg.titleBarStyle, 'hiddenInset');
  assert.equal(cfg.showCustomWindowControls, false);
  assert.equal(cfg.showPinButton, true);
  assert.equal(cfg.enableDragRegion, true);
  assert.equal(cfg.reserveMacTrafficLightInset, true);
});

test('Windows Electron uses frameless custom title bar with single set of custom buttons', () => {
  const cfg = getWindowChromeConfig('win32', true);
  assert.equal(cfg.useNativeFrame, false);
  assert.equal(cfg.titleBarStyle, 'hidden');
  assert.equal(cfg.showCustomWindowControls, true);
  assert.equal(cfg.showPinButton, true);
  assert.equal(cfg.enableDragRegion, true);
  assert.equal(cfg.reserveMacTrafficLightInset, false);
});

test('Web browser runtime never renders Electron window controls or pin button', () => {
  for (const platform of ['linux', 'darwin', 'win32', 'other'] as const) {
    const cfg = getWindowChromeConfig(platform, false);
    assert.equal(cfg.showCustomWindowControls, false);
    assert.equal(cfg.showPinButton, false);
    assert.equal(cfg.enableDragRegion, false);
  }
});
