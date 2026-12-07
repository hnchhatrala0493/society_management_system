import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { RefreshControl, StyleSheet, Text, View } from 'react-native';
import { Skeleton } from './components/community';
import { InitialAvatar } from './components/InitialAvatar';
import { CardLink, LoadMore, PrivatePhoto, usePages } from './components/household';
import { apiConfigured } from './services/api';
import { saveFile } from './services/files';
import { getNotice, listNotices, markNoticeRead, noticeAttachmentPath, noticeCategories, type NoticeAttachment, type SocietyNotice } from './services/notices';
import { Badge, Button, Field, Frame, Header, Icon, color, s } from './ui';
import { Chips, Loading, Notice, message, useLoad, type Option } from './visitorScreens';

const day = (iso: string) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso));
const size = (bytes: number) => bytes < 1024 * 1024 ? Math.max(1, Math.round(bytes / 1024)) + ' KB' : (bytes / 1024 / 1024).toFixed(1) + ' MB';
const readOptions: readonly Option[] = [['All', ''], ['Unread', 'true'], ['Read', 'false']];
const categoryOptions: readonly Option[] = [['All categories', ''], ...noticeCategories.map(name => [name, name] as const)];
const priorityOptions: readonly Option[] = [['Any priority', ''], ['Urgent', 'URGENT'], ['Important', 'IMPORTANT'], ['Normal', 'NORMAL']];
const dates = (notice: SocietyNotice) => day(notice.publishAt) + (notice.expiryAt ? ' · until ' + day(notice.expiryAt) : '');

function Marks({ notice }: { notice: SocietyNotice }) {
  return <View style={n.marks}>
    {notice.isPinned && <View style={n.mark}><Icon name="pin" size={14} /><Text style={n.markText}>Pinned</Text></View>}
    {notice.priority !== 'NORMAL' && <Badge status={notice.priority === 'URGENT' ? 'Urgent' : 'Important'} />}
    {notice.category && <Text style={s.small}>{notice.category}</Text>}
  </View>;
}

export function NoticeBoard() {
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [unread, setUnread] = useState('');
  const [category, setCategory] = useState('');
  const [priority, setPriority] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSearch(text.trim()), 350);
    return () => clearTimeout(timer);
  }, [text]);
  const load = useCallback((page: number, signal?: AbortSignal) => listNotices({ page, search, unread, category, priority }, signal), [search, unread, category, priority]);
  const pages = usePages<SocietyNotice, Awaited<ReturnType<typeof listNotices>>>([search, unread, category, priority].join('|'), load);
  const filtered = Boolean(search || unread || category || priority);
  const clear = () => { setText(''); setSearch(''); setUnread(''); setCategory(''); setPriority(''); };

  return <Frame screen="/notices" header={<Header title="Notice Board" caption={pages.first ? pages.first.unreadCount ? pages.first.unreadCount + ' unread' : 'All read' : undefined} back={false} />}
    refreshControl={apiConfigured ? <RefreshControl refreshing={pages.refreshing} onRefresh={pages.reload} tintColor={color.primary} /> : undefined}>
    {!apiConfigured ? <Notice icon="cloud-offline-outline" title="Notices unavailable" text="Society notices will appear when MyEgate is connected." /> : <>
      <Field placeholder="Search notices" value={text} onChangeText={setText} maxLength={60} returnKeyType="search" prefix={<View style={n.search}><Icon name="search" size={18} tint={color.muted} /></View>} />
      <Chips role="tab" options={readOptions} value={unread} onChange={setUnread} />
      <Chips label="Category" options={categoryOptions} value={category} onChange={setCategory} />
      <Chips label="Priority" options={priorityOptions} value={priority} onChange={setPriority} />
      {pages.error ? <Notice icon="alert-circle-outline" title="Could not load notices" text={pages.error} alert><Button label="Retry" onPress={pages.reload} /></Notice>
        : !pages.first ? <Skeleton label="Loading notices" />
          : !pages.items.length ? <Notice icon="megaphone-outline" title={filtered ? 'No matching notices' : 'No notices yet'} text={filtered ? 'Change the filters to see other notices.' : 'Announcements from your society will appear here.'}>
            {filtered && <Button label="Clear Filters" variant="outline" onPress={clear} />}</Notice>
            : <>
              {pages.items.map(notice => <CardLink key={notice.id} label={(notice.read ? '' : 'Unread: ') + notice.title} onPress={() => router.push(`/notice/${notice.id}`)}>
                <View style={n.row}>
                  <InitialAvatar name={notice.title} single />
                  <View style={[s.grow, n.copy]}>
                    <Marks notice={notice} />
                    <View style={n.title}>{!notice.read && <View style={n.dot} />}<Text style={[s.section, s.grow, notice.read && n.read]}>{notice.title}</Text></View>
                    <Text numberOfLines={2} style={s.body}>{notice.description}</Text>
                    <View style={s.between}><Text style={s.small}>{dates(notice)}</Text>
                      {notice.attachments.length > 0 && <View style={n.mark}><Icon name="attach" size={15} tint={color.muted} /><Text style={s.small}>{notice.attachments.length}</Text></View>}</View>
                  </View>
                </View>
              </CardLink>)}
              <LoadMore pages={pages} />
            </>}
    </>}
  </Frame>;
}

export function NoticeScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: notice, error, busy, reload } = useLoad(useCallback(async (signal: AbortSignal) => {
    const loaded = await getNotice(id, signal);
    // Opening a notice reads it; a failure here must not hide the notice.
    if (!loaded.read) await markNoticeRead(id).catch(() => {});
    return loaded;
  }, [id]));
  return <Frame header={<Header title="Notice" onBack={() => router.canGoBack() ? router.back() : router.replace('/notices')} />}
    refreshControl={<RefreshControl refreshing={Boolean(notice) && busy} onRefresh={() => void reload()} tintColor={color.primary} />}>
    {error ? <Notice icon="alert-circle-outline" title="Notice unavailable" text={error} alert><Button label="Retry" onPress={() => void reload()} /></Notice> : !notice ? <Loading label="Loading notice" /> : <>
      <View style={s.card}>
        <Marks notice={notice} />
        <Text accessibilityRole="header" style={s.heading}>{notice.title}</Text>
        <Text style={s.small}>Published {day(notice.publishAt)}{notice.expiryAt ? ' · Expires ' + day(notice.expiryAt) : ''}</Text>
        <Text selectable style={[s.body, n.text]}>{notice.description}</Text>
      </View>
      {notice.attachments.length > 0 && <Text accessibilityRole="header" style={s.section}>Attachments</Text>}
      {notice.attachments.map(file => <Attachment key={file.id} noticeId={notice.id} file={file} />)}
    </>}
  </Frame>;
}

function Attachment({ noticeId, file }: { noticeId: string; file: NoticeAttachment }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const path = noticeAttachmentPath(noticeId, file.id);
  async function save() {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await saveFile(path, file.name, file.mime); } catch (cause) { setError(message(cause, 'The file could not be opened.')); }
    finally { setBusy(false); }
  }
  return <View style={s.card}>
    {file.mime.startsWith('image/') && <PrivatePhoto path={path} icon="image-outline" label={'Preview of ' + file.name} wide />}
    <View style={s.between}><Icon name={file.mime === 'application/pdf' ? 'document-text-outline' : 'image-outline'} /><View style={s.grow}><Text style={s.label}>{file.name}</Text><Text style={s.small}>{size(file.bytes)}</Text></View></View>
    {error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text> : null}
    <Button label={busy ? 'Opening…' : 'Open or Download'} icon="download-outline" variant="outline" disabled={busy} onPress={() => void save()} />
  </View>;
}

const n = StyleSheet.create({
  search: { paddingLeft: 13 },
  row: { flexDirection: 'row', gap: 12 },
  copy: { gap: 6 },
  marks: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  mark: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  markText: { fontSize: 12, fontWeight: '700', color: color.primary },
  title: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  dot: { width: 9, height: 9, borderRadius: 5, backgroundColor: color.primary },
  read: { fontWeight: '600', color: color.muted },
  text: { color: color.ink },
});
