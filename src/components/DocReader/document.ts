const blocks = 'h1,h2,h3,h4,h5,h6,p,li,dt,dd,td,th,blockquote,figcaption,summary';
const containers = 'div,section,article,aside,ul,ol,dl,table,figure,details';
const excluded = 'nav,pre,script,style,button,form,iframe,svg,canvas,img,video,audio,input,select,textarea,' +
  '[hidden],[aria-hidden="true"],[role="button"],[data-reader-exclude],[data-markdown-exclude],.hash-link,.sr-only';

type Fragment = {node: Text; offset: number};
type Block = {element: Element; raw: string; fragments: Fragment[]};
type Sentence = {text: string; section: string; fingerprint: string; occurrence: number; index: number};
type ReadableBlock = Block & {sentences: Array<{start: number; end: number; sentence: Sentence}>};
export type DocumentText = {
  root: HTMLElement;
  sentences: Sentence[];
  sections: Array<{key: string; title: string; index: number}>;
  readableBlocks: ReadableBlock[];
};
export type Position = {index: number; offset: number};
export type Bookmark = {section: string; fingerprint: string; occurrence: number; offset: number; done?: true};

const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();

function fingerprint(text: string) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return `${text.length}-${(hash >>> 0).toString(36)}`;
}

function collectBlocks(root: HTMLElement, formula: string) {
  const result: Block[] = [];
  let current: Block | undefined;
  function append(element: Element, text: string, node?: Text) {
    if (!text) return;
    if (current?.element !== element) {
      current = {element, raw: '', fragments: []};
      result.push(current);
    }
    if (node) current.fragments.push({node, offset: current.raw.length});
    current.raw += text;
  }

  function visit(node: Node, block: Element) {
    if (node.nodeType === Node.TEXT_NODE) {
      append(block, node.textContent ?? '', node as Text);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const element = node as Element;
    if (element.matches(excluded)) return;
    const style = root.ownerDocument.defaultView?.getComputedStyle(element);
    if (style?.display === 'none' || style?.visibility === 'hidden') return;
    if (element.matches('[data-markdown-math]')) {
      if (element.getAttribute('display') !== 'true' && !element.hasAttribute('data-reader-display-math')) {
        append(block, ` ${formula} `);
      }
      return;
    }
    if (element.tagName === 'BR') {
      append(block, ' ');
      return;
    }
    const startsBlock = element.matches(blocks);
    const separatesBlocks = startsBlock || element.matches(containers);
    if (separatesBlocks) current = undefined;
    const children = element.matches('details:not([open])')
      ? Array.from(element.children).filter(child => child.tagName === 'SUMMARY')
      : element.childNodes;
    for (const child of Array.from(children)) visit(child, startsBlock ? element : block);
    if (separatesBlocks) current = undefined;
  }
  for (const child of Array.from(root.childNodes)) visit(child, root);
  return result;
}

function sentenceParts(text: string, segmenter: Intl.Segmenter) {
  const parts: Array<{text: string; start: number; end: number}> = [];
  for (const {segment, index} of segmenter.segment(text)) {
    let offset = 0;
    while (offset < segment.length) {
      let length = Math.min(120, segment.length - offset);
      if (offset + length < segment.length) {
        const candidate = segment.slice(offset, offset + length);
        const breakAt = Math.max(candidate.lastIndexOf(' '), candidate.lastIndexOf('，'), candidate.lastIndexOf('、'));
        if (breakAt >= 60) length = breakAt + 1;
        else if (/[\uD800-\uDBFF]/.test(candidate.at(-1) ?? '')) length--;
      }
      const piece = segment.slice(offset, offset + length);
      const spoken = piece.trim();
      if (spoken) {
        const start = index + offset + piece.length - piece.trimStart().length;
        parts.push({text: spoken, start, end: start + spoken.length});
      }
      offset += length;
    }
  }
  return parts;
}

export function readDocument(root: HTMLElement, language: string, formula: string): DocumentText {
  const segmenter = new Intl.Segmenter(language, {granularity: 'sentence'});
  const document: DocumentText = {root, sentences: [], sections: [], readableBlocks: []};
  const headings = new Map<string, number>();
  const occurrences = new Map<string, number>();
  let section = '';
  for (const block of collectBlocks(root, formula)) {
    const text = normalize(block.raw);
    if (!text) continue;
    if (/^H[1-6]$/.test(block.element.tagName)) {
      const key = block.element.id || fingerprint(text);
      const occurrence = (headings.get(key) ?? 0) + 1;
      headings.set(key, occurrence);
      section = `${key}:${occurrence}`;
      document.sections.push({key: section, title: text, index: document.sentences.length});
    }
    const sentences = sentenceParts(text, segmenter).map(part => {
      const key = fingerprint(part.text);
      const withinSection = JSON.stringify([section, key]);
      const occurrence = (occurrences.get(withinSection) ?? 0) + 1;
      occurrences.set(withinSection, occurrence);
      const sentence = {text: part.text, section, fingerprint: key, occurrence, index: document.sentences.length};
      document.sentences.push(sentence);
      return {start: part.start, end: part.end, sentence};
    });
    document.readableBlocks.push({...block, sentences});
  }
  return document;
}

export function selectionPosition(document: DocumentText, range: Range): Position | undefined {
  if (range.collapsed || !document.root.contains(range.startContainer) || !document.root.contains(range.endContainer)) return;
  for (const block of document.readableBlocks) {
    for (const {node, offset} of block.fragments) {
      if (range.comparePoint(node, 0) > 0 || range.comparePoint(node, node.length) < 0) continue;
      const start = node === range.startContainer ? range.startOffset : 0;
      const end = node === range.endContainer ? range.endOffset : node.length;
      if (!node.data.slice(start, end).trim()) continue;
      const character = normalize(block.raw.slice(0, offset + start)).length;
      const part = block.sentences.find(sentence => sentence.end > character);
      if (part) return {index: part.sentence.index, offset: Math.max(0, character - part.start)};
    }
  }
}

export function bookmarkAt(document: DocumentText, index: number, offset = 0, done = false): Bookmark {
  const {section, fingerprint, occurrence} = document.sentences[index];
  return {section, fingerprint, occurrence, offset, ...(done ? {done: true as const} : {})};
}

export function restorePosition(document: DocumentText, bookmark: Bookmark | undefined) {
  const matchingSentence = bookmark && document.sentences.find(sentence => sentence.section === bookmark.section &&
    sentence.fingerprint === bookmark.fingerprint && sentence.occurrence === bookmark.occurrence);
  if (matchingSentence) {
    return {
      index: matchingSentence.index,
      offset: Math.max(0, Math.min(bookmark.offset, matchingSentence.text.length - 1)),
      done: bookmark.done === true && matchingSentence.index === document.sentences.length - 1,
    };
  }
  const section = document.sections.find(item => item.key === bookmark?.section);
  return {index: section?.index ?? 0, offset: 0, done: false};
}

function normalizeLanguage(language: string) {
  return language.toLowerCase().replaceAll('_', '-');
}

export function voiceId(voice: SpeechSynthesisVoice) {
  return JSON.stringify([normalizeLanguage(voice.lang), voice.voiceURI || voice.name]);
}

function voiceQuality(voice: SpeechSynthesisVoice) {
  const description = `${voice.name} ${voice.voiceURI}`;
  if (/\b(?:natural|neural|premium)\b|自然|神经网络|神經網絡|优质|優質/i.test(description)) return 3;
  if (/\benhanced\b|增强|增強/i.test(description)) return 2;
  if (/\b(?:eloquence|super-compact)\b/i.test(description)) return 0;
  return 1;
}

export function localVoices(voices: SpeechSynthesisVoice[], language: string) {
  const lang = normalizeLanguage(language);
  const primary = lang.split('-')[0];
  const mandarin = primary === 'zh' || primary === 'cmn';
  const ranked = voices.filter(voice => voice.localService)
    .map(voice => ({voice, lang: normalizeLanguage(voice.lang)}))
    .filter(entry => mandarin
      ? /^(?:cmn|zh-hans)(?:-|$)|^zh(?:-(?:cn|tw|sg))?$/.test(entry.lang)
      : entry.lang.split('-')[0] === primary)
    .map(entry => ({
      voice: entry.voice,
      localeMatch: mandarin ? !/-(?:tw|sg)$/.test(entry.lang) : entry.lang === lang,
      quality: voiceQuality(entry.voice),
      // Chrome on macOS also uses the display name as the URI for basic voices.
      mandarinNarrator: mandarin && /^(?:ting[ -]?ting\b|婷婷)/i.test(entry.voice.name),
    }));
  ranked.sort((a, b) => Number(b.localeMatch) - Number(a.localeMatch) ||
    b.quality - a.quality || Number(b.mandarinNarrator) - Number(a.mandarinNarrator) ||
    Number(b.voice.default) - Number(a.voice.default));
  const unique = new Map<string, SpeechSynthesisVoice>();
  for (const {voice} of ranked) {
    const id = voiceId(voice);
    if (!unique.has(id)) unique.set(id, voice);
  }
  return [...unique.values()];
}
