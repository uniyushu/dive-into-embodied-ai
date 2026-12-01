import assert from 'node:assert/strict';
import test from 'node:test';
import domino from '@mixmark-io/domino';
import {bookmarkAt, localVoices, readDocument, restorePosition, selectionPosition} from '../src/components/DocReader/document.ts';

function model(html) {
  const window = domino.createWindow(`<article>${html}</article>`);
  globalThis.Node = window.Node;
  return readDocument(window.document.querySelector('article'), 'zh-Hans', '公式');
}

test('reads visible prose once and skips code and display math', () => {
  const book = model(`<h2 id="intro">导论<a class="hash-link">#</a></h2>
    <p>内联<mjx-container data-markdown-math="x"><svg><text>x</text></svg></mjx-container>例子。</p>
    <mjx-container data-markdown-math="y" display="true">隐藏的公式</mjx-container>
    <pre><code>Skip code</code></pre><p hidden>Hidden content</p>
    <details><summary>补充说明</summary><p>折叠内容</p></details>
    <blockquote><p>提示。</p></blockquote><ul><li>外层<ul><li>内层</li></ul></li></ul>`);
  assert.deepEqual(book.sentences.map(sentence => sentence.text), ['导论', '内联 公式 例子。', '补充说明', '提示。', '外层', '内层']);
});

test('starts from text selected inside an inline element', () => {
  const book = model('<p>前一句。新的一句中<em>从这里开始</em>继续。</p>');
  const node = book.root.querySelector('em').firstChild;
  const fakeRange = {collapsed: false, startContainer: node, endContainer: node, startOffset: 1, endOffset: 3,
    comparePoint: (target, offset) => target === node ? offset < 1 ? -1 : offset > 3 ? 1 : 0 : -1};
  const {index, offset} = selectionPosition(book, fakeRange);
  assert.equal(book.sentences[index].text.slice(offset), '这里开始继续。');
});

test('restores a bookmarked sentence after insertions, then falls back to its heading', () => {
  const book = model('<h2 id="intro">导论</h2><p>第一句。第二句。</p>');
  const bookmark = bookmarkAt(book, 2, 1);
  assert.deepEqual(restorePosition(book, bookmark), {index: 2, offset: 1, done: false});
  const edited = model('<h2 id="intro">导论</h2><p>新内容。第一句。第二句。</p>');
  assert.deepEqual(restorePosition(edited, bookmark), {index: 3, offset: 1, done: false});
  const removed = model('<h1>标题</h1><h2 id="intro">导论</h2><p>第一句。</p>');
  assert.deepEqual(restorePosition(removed, bookmark), {index: 1, offset: 0, done: false});
});

test('ranks local Mandarin voices by locale and quality without using remote or Cantonese voices', () => {
  const cantonese = {name: 'Sinji', lang: 'zh-HK', voiceURI: 'sinji', localService: true};
  const remote = {name: 'Natural Mandarin', lang: 'zh-CN', voiceURI: 'remote', localService: false};
  const basic = {name: 'Tingting', lang: 'zh_CN', voiceURI: 'com.apple.voice.compact.zh-CN.Tingting', localService: true, default: true};
  const enhanced = {...basic, name: '婷婷（增强）', voiceURI: 'com.apple.voice.enhanced.zh-CN.Tingting', default: false};
  const premium = {...basic, lang: 'cmn-Hans-CN', voiceURI: 'com.apple.voice.premium.zh-CN.Tingting', default: false};
  const taiwan = {...premium, lang: 'zh-TW'};
  assert.deepEqual(localVoices([cantonese, remote], 'zh-Hans'), []);
  assert.deepEqual(localVoices([cantonese, remote, basic, enhanced, taiwan, premium, enhanced], 'zh-Hans'),
    [premium, enhanced, basic, taiwan]);
});

test('preserves the requested non-Chinese locale before choosing a same-language fallback', () => {
  const british = {name: 'Natural UK', lang: 'en-GB', voiceURI: 'british', localService: true};
  const american = {name: 'US', lang: 'en-US', voiceURI: 'american', localService: true};
  const italian = {name: 'Italian', lang: 'it-IT', voiceURI: 'italian', localService: true};
  assert.deepEqual(localVoices([british, italian, american], 'en_US'), [american, british]);
  assert.deepEqual(localVoices([british, american, italian], 'en'), [british, american]);
});

test('prefers the Mandarin narrator when Chrome exposes only basic display names', () => {
  const eddy = {name: 'Eddy (Chinese (China mainland))', lang: 'zh-CN', voiceURI: 'Eddy (Chinese (China mainland))', localService: true, default: true};
  const tingting = {...eddy, name: 'Tingting (Chinese (China mainland))', voiceURI: 'Tingting (Chinese (China mainland))', default: false};
  assert.deepEqual(localVoices([eddy, tingting], 'zh-Hans'), [tingting, eddy]);
});
