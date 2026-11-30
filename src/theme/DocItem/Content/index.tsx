import React, {useRef} from 'react';
import Link from '@docusaurus/Link';
import {translate} from '@docusaurus/Translate';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import {useDoc} from '@docusaurus/plugin-content-docs/client';
import DocItemContent from '@theme-original/DocItem/Content';
import type {Props} from '@theme/DocItem/Content';
import TranslationNotice from '@site/src/components/TranslationNotice';
import DocReader from '@site/src/components/DocReader';

export default function LocalizedDocItemContent(props: Props) {
  const {i18n} = useDocusaurusContext();
  const {metadata} = useDoc();
  // Docusaurus falls back to docs/ when a translated Markdown file is absent.
  const isChineseFallback = i18n.currentLocale !== i18n.defaultLocale && metadata.source.startsWith('@site/docs/');
  const language = isChineseFallback ? i18n.defaultLocale : i18n.currentLocale;
  const documentKey = JSON.stringify(['site', metadata.id, language]);
  const content = useRef<HTMLDivElement>(null);

  return (
    <>
      <DocReader key={documentKey} documentKey={documentKey} content={content} language={language} extra={(
        <Link to="/reader" className="button button--secondary button--sm">
          {translate({id: 'docReader.local.open', message: '打开本机目录'})}
        </Link>
      )} />
      <div data-markdown-content>
        {isChineseFallback && <TranslationNotice />}
        <div ref={content} lang={isChineseFallback ? language : undefined}>
          <DocItemContent {...props} />
        </div>
      </div>
    </>
  );
}
