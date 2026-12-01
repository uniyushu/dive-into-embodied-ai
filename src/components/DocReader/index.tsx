import React, {useEffect, useRef, useState} from 'react';
import type {ReactNode, RefObject} from 'react';
import {translate} from '@docusaurus/Translate';
import {bookmarkAt, localVoices, readDocument, restorePosition, selectionPosition, voiceId} from './document';
import type {DocumentText, Position} from './document';
import {load, rates, readBookmark, readRate, save, saveBookmark} from './storage';
import styles from './styles.module.css';

type Phase = 'idle' | 'playing' | 'paused' | 'done';
type Issue = 'unsupported' | 'voice' | 'speech' | 'selection' | 'empty';
type Props = {
  content: RefObject<HTMLElement | null>;
  documentKey: string;
  language: string;
  extra?: ReactNode;
};

function issueLabel(issue: Issue) {
  switch (issue) {
    case 'unsupported': return translate({id: 'docReader.unsupported', message: '此浏览器不支持网页朗读。'});
    case 'voice': return translate({id: 'docReader.voiceMissing', message: '浏览器没有提供适合本文语言的本机音色。'});
    case 'speech': return translate({id: 'docReader.speechError', message: '播放中断，可从当前断点重试。'});
    case 'selection': return translate({id: 'docReader.selectionError', message: '请选择正文中可以朗读的文字。'});
    case 'empty': return translate({id: 'docReader.empty', message: '本文没有可朗读的正文。'});
  }
}

export default function DocReader({content, documentKey, language, extra}: Props) {
  const formula = language.toLowerCase().startsWith('zh') ? '公式' : 'formula';
  const primaryLanguage = language.toLowerCase().split(/[-_]/)[0];
  const voicePreference = `voice:${primaryLanguage === 'cmn' ? 'zh' : primaryLanguage}`;
  const [sections, setSections] = useState<DocumentText['sections']>([]);
  const [section, setSection] = useState('');
  const [hasSelection, setHasSelection] = useState(false);
  const [rate, setRate] = useState(1);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceChoice, setVoiceChoice] = useState('');
  const [phase, setPhase] = useState<Phase>('idle');
  const [issue, setIssue] = useState<Issue>();
  const [ready, setReady] = useState(false);
  const selection = useRef<Range | undefined>(undefined);
  const utterance = useRef<SpeechSynthesisUtterance | undefined>(undefined);
  const run = useRef(0);
  const playbackRate = useRef(1);
  const playbackVoice = useRef<SpeechSynthesisVoice | undefined>(undefined);

  function selectVoice(available: SpeechSynthesisVoice[], preferred: string) {
    const selected = available.find(voice => voiceId(voice) === preferred);
    playbackVoice.current = selected ?? available[0];
    setVoiceChoice(selected ? preferred : '');
    return playbackVoice.current;
  }

  function refreshVoiceOptions(engine: SpeechSynthesis) {
    const available = localVoices(engine.getVoices(), language);
    setVoices(available);
    return selectVoice(available, load<string>(voicePreference) ?? '');
  }

  function cancelPlayback() {
    run.current++;
    if (utterance.current) {
      utterance.current = undefined;
      window.speechSynthesis.cancel();
    }
  }

  useEffect(() => {
    const root = content.current;
    if (!root) return;
    const savedRate = readRate();
    playbackRate.current = savedRate;
    setRate(savedRate);
    const refreshSections = () => {
      const book = readDocument(root, language, formula);
      setSections(book.sections);
      return book;
    };
    const book = refreshSections();
    const bookmark = readBookmark(documentKey);
    setPhase(bookmark ? (restorePosition(book, bookmark).done ? 'done' : 'paused') : 'idle');
    const supported = 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
    const refreshVoices = () => {
      if (!supported) {
        setIssue('unsupported');
        return;
      }
      const voice = refreshVoiceOptions(window.speechSynthesis);
      if (!book.sentences.length) setIssue('empty');
      else if (!voice) setIssue('voice');
      else setIssue(previous => previous === 'voice' ? undefined : previous);
    };
    refreshVoices();
    if (supported) window.speechSynthesis.addEventListener('voiceschanged', refreshVoices);
    setReady(supported && !!book.sentences.length);

    const clearSelection = () => {
      selection.current = undefined;
      setHasSelection(false);
    };
    const captureSelection = () => {
      const selected = root.ownerDocument.getSelection();
      if (!selected?.rangeCount || selected.isCollapsed) return;
      const range = selected.getRangeAt(0);
      if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
        clearSelection();
        return;
      }
      selection.current = range.cloneRange();
      setHasSelection(true);
    };
    const pageHide = () => {
      if (utterance.current) {
        cancelPlayback();
        setPhase('paused');
      }
    };
    root.addEventListener('pointerdown', clearSelection);
    root.addEventListener('toggle', refreshSections, true);
    root.ownerDocument.addEventListener('selectionchange', captureSelection);
    window.addEventListener('pagehide', pageHide);
    return () => {
      cancelPlayback();
      root.removeEventListener('pointerdown', clearSelection);
      root.removeEventListener('toggle', refreshSections, true);
      root.ownerDocument.removeEventListener('selectionchange', captureSelection);
      window.removeEventListener('pagehide', pageHide);
      if (supported) window.speechSynthesis.removeEventListener('voiceschanged', refreshVoices);
    };
  }, [content, documentKey, formula, language, voicePreference]);

  function start(from: 'saved' | 'beginning' | 'selection' | 'section') {
    const root = content.current;
    if (!root || !ready) return;
    const book = readDocument(root, language, formula);
    if (!book.sentences.length) {
      setIssue('empty');
      return;
    }
    let position: Position = {index: 0, offset: 0};
    if (from === 'saved') {
      const previous = restorePosition(book, readBookmark(documentKey));
      if (!previous.done) position = previous;
    } else if (from === 'selection') {
      const target = selection.current && selectionPosition(book, selection.current);
      if (!target) {
        setIssue('selection');
        return;
      }
      position = target;
    } else if (from === 'section') {
      const target = book.sections.find(item => item.key === section);
      if (!target) return;
      position.index = target.index;
    }

    const engine = window.speechSynthesis;
    cancelPlayback();
    if (!playbackVoice.current && !refreshVoiceOptions(engine)) {
      setIssue('voice');
      if (phase === 'playing') setPhase('paused');
      return;
    }
    setIssue(undefined);
    const token = run.current;
    setPhase('playing');

    function speak(index: number, offset = 0) {
      const sentence = book.sentences[index];
      saveBookmark(documentKey, bookmarkAt(book, index, offset));
      const voice = playbackVoice.current;
      if (!voice) {
        setPhase('paused');
        setIssue('voice');
        return;
      }
      const speech = new SpeechSynthesisUtterance(sentence.text.slice(offset).trimStart());
      speech.voice = voice;
      speech.lang = voice.lang;
      speech.rate = playbackRate.current;
      speech.onend = () => {
        if (run.current !== token || utterance.current !== speech) return;
        utterance.current = undefined;
        if (index < book.sentences.length - 1) speak(index + 1);
        else {
          saveBookmark(documentKey, bookmarkAt(book, index, 0, true));
          setPhase('done');
        }
      };
      speech.onerror = () => {
        if (run.current !== token || utterance.current !== speech) return;
        utterance.current = undefined;
        setPhase('paused');
        setIssue('speech');
      };
      utterance.current = speech;
      engine.speak(speech);
    }
    speak(position.index, position.offset);
  }

  function pause() {
    cancelPlayback();
    setPhase('paused');
  }

  function setSpeed(value: number) {
    playbackRate.current = value;
    setRate(value);
    save('rate', value);
  }

  function changeVoice(preferred: string) {
    save(voicePreference, preferred);
    selectVoice(voices, preferred);
  }

  const play = translate({id: 'docReader.play', message: '朗读'});
  const pauseLabel = translate({id: 'docReader.pause', message: '暂停'});
  const resume = translate({id: 'docReader.resume', message: '续读'});
  const restart = translate({id: 'docReader.restart', message: '从头读'});

  return (
    <section className={styles.player} aria-label={play} data-reader-exclude>
      <div className={styles.controls}>
        <button type="button" className="button button--primary button--sm" disabled={!ready}
          onClick={() => phase === 'playing' ? pause() : start('saved')}>
          {phase === 'playing' ? pauseLabel : phase === 'paused' ? resume : phase === 'done' ? restart : play}
        </button>
        {(phase === 'playing' || phase === 'paused') && (
          <button type="button" className="button button--secondary button--sm" onClick={() => start('beginning')}>{restart}</button>
        )}
        <label className={styles.field}>
          {translate({id: 'docReader.rate', message: '语速'})}
          <select value={rate} onChange={event => setSpeed(Number(event.currentTarget.value))}>
            {rates.map(speed => <option key={speed} value={speed}>{speed}×</option>)}
          </select>
        </label>
        {!!voices.length && (
          <label className={styles.field}>
            {translate({id: 'docReader.voice', message: '音色'})}
            <select className={styles.voiceSelect} value={voiceChoice} onChange={event => changeVoice(event.currentTarget.value)}>
              <option value="">{translate({id: 'docReader.voiceAutomatic', message: '自动（{voice}）'}, {voice: voices[0].name})}</option>
              {voices.map(voice => <option key={voiceId(voice)} value={voiceId(voice)}>{voice.name}</option>)}
            </select>
          </label>
        )}
        {extra}
      </div>
      <div className={styles.controls}>
        <select className={styles.sectionSelect} value={section} disabled={!sections.length}
          aria-label={translate({id: 'docReader.chooseSection', message: '选择小节'})} onChange={event => setSection(event.currentTarget.value)}>
          <option value="">{translate({id: 'docReader.chooseSection', message: '选择小节'})}</option>
          {sections.map(({key, title}) => <option key={key} value={key}>{title}</option>)}
        </select>
        <button type="button" className="button button--secondary button--sm" disabled={!ready || !section}
          onClick={() => start('section')}>{translate({id: 'docReader.fromSection', message: '从小节读'})}</button>
        <button type="button" className="button button--secondary button--sm" disabled={!ready || !hasSelection}
          onMouseDown={event => event.preventDefault()} onClick={() => start('selection')}>
          {translate({id: 'docReader.fromSelection', message: '从选区朗读'})}
        </button>
      </div>
      <div role="status" className={styles.status}>
        {issue ? issueLabel(issue) : phase === 'done' ? translate({id: 'docReader.done', message: '已读完'}) : null}
      </div>
    </section>
  );
}
