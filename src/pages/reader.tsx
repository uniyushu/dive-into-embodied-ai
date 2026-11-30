import React, {useEffect, useRef, useState} from 'react';
import type {ReactNode} from 'react';
import {translate} from '@docusaurus/Translate';
import Layout from '@theme/Layout';
import DocReader from '@site/src/components/DocReader';
import {load, save} from '@site/src/components/DocReader/storage';
import styles from '@site/src/components/DocReader/styles.module.css';

type FolderRecord = {id: string; name: string; label: string; lastPath?: string};
type Folder = {record: FolderRecord; files: Map<string, File>};
type OpenDocument = {path: string; language: string; content: ReactNode};
type Issue = 'emptyFolder' | 'differentFolder' | 'unsupported' | 'readFailed';

function issueLabel(issue: Issue) {
  switch (issue) {
    case 'emptyFolder': return translate({id: 'docReader.local.emptyFolder', message: '这个目录没有 Markdown 或 MDX 文件。'});
    case 'differentFolder': return translate({id: 'docReader.local.differentFolder', message: '所选目录与最近目录的名称不一致。请重新选择，或将其作为新目录打开。'});
    case 'unsupported': return translate({id: 'docReader.local.unsupported', message: '此浏览器不支持选择本机目录。'});
    case 'readFailed': return translate({id: 'docReader.local.readFailed', message: '无法读取这份文档，请检查 Markdown 或 MDX 格式。'});
  }
}

export default function LocalDocsReader() {
  const [recent, setRecent] = useState<FolderRecord[]>([]);
  const [folder, setFolder] = useState<Folder>();
  const [opened, setOpened] = useState<OpenDocument>();
  const [path, setPath] = useState('');
  const [filter, setFilter] = useState('');
  const [issue, setIssue] = useState<Issue>();
  const [loading, setLoading] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const recentRecords = useRef<FolderRecord[]>([]);
  const selectedFolders = useRef(new Map<string, Folder>());
  const reopen = useRef<FolderRecord | undefined>(undefined);
  const request = useRef(0);
  const title = translate({id: 'docReader.local.title', message: '本机文档朗读'});
  const search = translate({id: 'docReader.local.search', message: '搜索文件路径'});

  useEffect(() => {
    const history = load<FolderRecord[]>('folders');
    if (Array.isArray(history)) {
      recentRecords.current = history.filter(entry => entry && typeof entry.id === 'string' &&
        typeof entry.name === 'string' && typeof entry.label === 'string');
      setRecent(recentRecords.current);
    }
    return () => { request.current++; };
  }, []);

  function remember(record: FolderRecord) {
    const updated = [record, ...recentRecords.current.filter(item => item.id !== record.id)];
    recentRecords.current = updated;
    setRecent(updated);
    save('folders', updated);
  }

  async function openFile(selected: Folder, relativePath: string) {
    const file = selected.files.get(relativePath);
    if (!file) return;
    const token = ++request.current;
    setOpened(undefined);
    setIssue(undefined);
    setPath(relativePath);
    setLoading(true);
    try {
      const [source, {parseLocalDocument}] = await Promise.all([
        file.text(), import('@site/src/components/DocReader/localDocument'),
      ]);
      if (request.current !== token) return;
      const document = parseLocalDocument(source, relativePath);
      setOpened({path: relativePath, ...document});
      selected.record = {...selected.record, lastPath: relativePath};
      remember(selected.record);
    } catch {
      if (request.current === token) setIssue('readFailed');
    } finally {
      if (request.current === token) setLoading(false);
    }
  }

  function switchFolder(selected: Folder) {
    setFolder(selected);
    setFilter('');
    const previous = selected.record.lastPath;
    const initialPath = previous && selected.files.has(previous) ? previous : selected.files.keys().next().value;
    if (initialPath) void openFile(selected, initialPath);
  }

  function pickFolder(previous?: FolderRecord) {
    const existing = previous && selectedFolders.current.get(previous.id);
    if (existing) {
      switchFolder(existing);
      return;
    }
    const input = picker.current;
    if (!input || !('webkitdirectory' in input)) {
      setIssue('unsupported');
      return;
    }
    reopen.current = previous;
    input.value = '';
    input.setAttribute('webkitdirectory', '');
    input.click();
  }

  function readFolder(fileList: FileList | null) {
    if (!fileList?.length) {
      setIssue('emptyFolder');
      return;
    }
    const name = fileList[0].webkitRelativePath.split('/')[0];
    const entries: Array<[string, File]> = [];
    for (const file of Array.from(fileList)) {
      const slash = file.webkitRelativePath.indexOf('/');
      if (slash < 0) continue;
      const filePath = file.webkitRelativePath.slice(slash + 1);
      if (/\.mdx?$/i.test(filePath)) entries.push([filePath, file]);
    }
    if (!entries.length) {
      setIssue('emptyFolder');
      return;
    }
    const previous = reopen.current;
    if (previous && previous.name !== name) {
      setIssue('differentFolder');
      return;
    }
    const namesakes = recentRecords.current.filter(record => record.name === name).length;
    const record = previous ?? {name, id: crypto.randomUUID(), label: namesakes ? `${name} (${namesakes + 1})` : name};
    const files = new Map(entries.sort(([first], [second]) => first.localeCompare(second, undefined, {numeric: true})));
    const selected = {record, files};
    selectedFolders.current.set(record.id, selected);
    remember(record);
    switchFolder(selected);
  }

  const visiblePaths = folder ? [...folder.files.keys()].filter(filePath => filePath.toLowerCase().includes(filter.toLowerCase().trim())) : [];
  const documentKey = folder && opened && JSON.stringify(['local', folder.record.id, opened.path]);

  return (
    <Layout title={title}>
      <main className={`container ${styles.library}`}>
        <aside className={styles.files} aria-label={title}>
          <h1>{title}</h1>
          <input ref={picker} type="file" multiple hidden onChange={event => readFolder(event.currentTarget.files)} />
          <button type="button" className="button button--primary button--sm" onClick={() => pickFolder()}>
            {translate({id: 'docReader.local.open', message: '打开本机目录'})}
          </button>
          {!!recent.length && <>
            <h2 className="margin-top--md">{translate({id: 'docReader.local.recent', message: '最近目录'})}</h2>
            <ul className={styles.folderMenu}>
              {recent.map(record => <li key={record.id}>
                <button type="button" className={styles.pathButton} aria-current={folder?.record.id === record.id ? 'page' : undefined}
                  onClick={() => pickFolder(record)}>{record.label}</button>
              </li>)}
            </ul>
          </>}
          {folder && <>
            <input type="search" value={filter} aria-label={search} placeholder={search}
              onChange={event => setFilter(event.currentTarget.value)} />
            <ul className={styles.fileList} aria-label={folder.record.label}>
              {visiblePaths.map(filePath => <li key={filePath}>
                <button type="button" className={styles.pathButton} aria-current={path === filePath ? 'page' : undefined}
                  onClick={() => { if (path !== filePath || !opened) void openFile(folder, filePath); }}>{filePath}</button>
              </li>)}
            </ul>
            {!visiblePaths.length && <p>{translate({id: 'docReader.local.noMatch', message: '没有匹配的文件。'})}</p>}
          </>}
        </aside>
        <div>
          <div role="status" className={styles.status}>
            {issue ? issueLabel(issue) : loading ? translate({id: 'docReader.local.loading', message: '正在读取文档…'}) : null}
          </div>
          {opened && documentKey && <>
            <DocReader key={documentKey} documentKey={documentKey} content={content} language={opened.language} />
            <article ref={content} className="markdown" lang={opened.language}>{opened.content}</article>
          </>}
        </div>
      </main>
    </Layout>
  );
}
