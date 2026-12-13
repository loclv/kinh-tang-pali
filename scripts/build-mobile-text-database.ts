import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { COLLECTIONS, listCollection, loadLock } from '../src/lib/canon/load';
import { composeDocument } from '../src/lib/canon/document';
import { playlistTracks } from '../src/lib/canon/audio-playlist';
import type { CollectionCode } from '../src/lib/canon/types';
import { prepareOfflineDocument, tokenizeSearchText } from '../apps/mobile/src/offline-database-core';

const ROOT = process.cwd();
const OUTPUT = path.resolve(process.env.MOBILE_TEXT_DB_DIR ?? '.cache/mobile/offline-text-db');
const identity = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps/mobile/app-identity.json'), 'utf8')) as { version: string };
const digest = createHash('sha256');
const documentIds = new Map<string, number>();
const terms = new Map<string, number[]>();
const collections: Array<{
  code: CollectionCode;
  titleVi: string;
  titlePali: string;
  documents: Array<{
    id: number;
    uid: string;
    order: number;
    title: string;
    titleEnglish?: string;
    titlePali?: string;
    hasEnglishText: boolean;
    status: string;
    segmentCount: number;
    hasProjectData: boolean;
    audioAvailable: boolean;
  }>;
}> = [];
let documentCount = 0;
let segmentCount = 0;
let excludedVietnameseDocuments = 0;
let excludedVietnameseSegments = 0;

function writeJson(file: string, value: unknown): Buffer {
  const data = Buffer.from(`${JSON.stringify(value)}\n`, 'utf8');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  const relative = path.relative(OUTPUT, file).split(path.sep).join('/');
  digest.update(relative).update('\0').update(data);
  return data;
}

function addTokens(docId: number, values: Array<string | undefined>) {
  const unique = new Set<string>();
  for (const value of values) {
    if (!value) continue;
    for (const token of tokenizeSearchText(value)) unique.add(token);
  }
  for (const token of unique) {
    const ids = terms.get(token) ?? [];
    ids.push(docId);
    terms.set(token, ids);
  }
}

function safeUid(uid: string) {
  if (!/^[a-z][a-z0-9.-]*$/.test(uid)) throw new Error(`Unsafe sutta UID in catalog: ${uid}`);
  return uid;
}

fs.rmSync(OUTPUT, { recursive: true, force: true });
fs.mkdirSync(OUTPUT, { recursive: true });

for (const definition of COLLECTIONS) {
  const code = definition.code;
  const playlist = playlistTracks(code);
  writeJson(path.join(OUTPUT, 'audio', `${code}.json`), playlist);
  const documents = [];
  for (const catalogItem of listCollection(code)) {
    const uid = safeUid(catalogItem.uid);
    const doc = composeDocument(code, uid);
    const { document: exportDoc, excludedViCurrentSegments } = prepareOfflineDocument(doc);
    if (excludedViCurrentSegments > 0) {
      excludedVietnameseDocuments++;
      excludedVietnameseSegments += excludedViCurrentSegments;
    }
    const id = documentCount++;
    const audioAvailable = playlist.some(track => track.uid === uid);
    const suttaTitleSegment = exportDoc.segments.find(segment => segment.id.endsWith(':0.3'));
    const sectionTitleSegment = exportDoc.segments.find(segment => segment.id.endsWith(':0.2'));
    const titleEnglish = suttaTitleSegment?.en?.trim()
      || (!suttaTitleSegment ? sectionTitleSegment?.en?.trim() : undefined);
    const titlePali = suttaTitleSegment?.pali?.trim() || sectionTitleSegment?.pali?.trim() || doc.paliTitle;
    const hasEnglishText = exportDoc.segments.some(segment => segment.en?.trim()
      && !/:0\.\d+$/.test(segment.id));
    const relative = path.join('texts', code, `${uid}.json`);
    writeJson(path.join(OUTPUT, relative), exportDoc);
    documentIds.set(`${code}/${uid}`, id);
    documents.push({
      id,
      collection: code,
      uid,
      order: catalogItem.order,
      title: doc.viTitle,
      titleEnglish,
      titlePali,
      hasEnglishText,
      status: doc.status,
      segmentCount: doc.segments.length,
      hasProjectData: doc.hasProjectData,
      audioAvailable,
    });
    segmentCount += doc.segments.length;
    addTokens(id, [uid, doc.viTitle, titleEnglish, titlePali, doc.summary, ...exportDoc.segments.flatMap(segment => [
      segment.pali, segment.en, segment.viCurrent, segment.vi, segment.commentVi,
    ])]);
  }
  collections.push({
    code,
    titleVi: definition.titleVi,
    titlePali: definition.titlePali,
    documents,
  });
  console.log(`${code}: ${documents.length.toLocaleString()} texts`);
}

if (documentCount === 0 || segmentCount === 0 || collections.length !== 5) {
  throw new Error('Offline database is incomplete: expected all five Nikāyas and their segments.');
}
if (documentIds.size !== documentCount) throw new Error('Offline database contains duplicate text IDs.');

writeJson(path.join(OUTPUT, 'catalog.json'), {
  schemaVersion: 1,
  sourceCommit: loadLock().commit,
  documentCount,
  segmentCount,
  collections,
});

const searchTerms = Object.fromEntries([...terms.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
writeJson(path.join(OUTPUT, 'search-index.json'), { schemaVersion: 1, terms: searchTerms });

writeJson(path.join(OUTPUT, 'manifest.json'), {
  format: 'kinh-tang-pali-mobile-text-database',
  schemaVersion: 1,
  appVersion: identity.version,
  sourceCommit: loadLock().commit,
  contentSha256: digest.copy().digest('hex'),
  documentCount,
  segmentCount,
  collectionCount: collections.length,
  fileCount: documentCount + collections.length + 3,
  searchTerms: terms.size,
  onlineOnly: ['audio'],
  excluded: {
    images: true,
    audioFiles: true,
    unassertedReferenceTranslations: {
      layer: 'viCurrent',
      documents: excludedVietnameseDocuments,
      segments: excludedVietnameseSegments,
      reason: 'redistribution license is not asserted in the pinned source',
    },
    legacyFullTextTranslations: 'not part of the segmented JSON store',
  },
});

console.log(`JSON database: ${documentCount.toLocaleString()} texts, ${segmentCount.toLocaleString()} segments, ${terms.size.toLocaleString()} search terms`);
