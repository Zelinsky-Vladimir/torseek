import type { AudioFilter, SubsFilter } from '../../core/filters'
import type { MediaTracks } from '../../core/media-tracks'
import { create } from 'zustand'
import type { TorrentPreview, AppSettings, IndexerInfo, IndexerStatus, Release, TitleInfo, TorrentInfo, UpdateStatus } from '../../shared/api'
import type { ChipId } from '../../core/filters'
import { withLiveSeeds, type ReleaseGroup } from '../../core/release'
import { api } from './api'
import { applyTheme } from './theme'
import { resolveLang, setLang, t, translateError, type Lang } from './i18n'

export type Page = 'search' | 'downloads' | 'trackers' | 'settings'
export type SortKey = 'relevance' | 'seeders' | 'newest' | 'size-desc' | 'size-asc' | 'name'

export interface Toast {
  id: number
  kind: 'info' | 'success' | 'error'
  text: string
  action?: { label: string; run: () => void }
}

export type GrabState = 'loading' | 'done' | 'error'

interface State {
  page: Page
  setPage: (p: Page) => void
  /** Tracker to expand when the Trackers page opens */
  focusTracker?: string
  openTracker: (id: string) => void
  passChallenge: (id: string, name: string) => Promise<void>

  // search
  query: string
  /** Category chip ids (client-side filter) */
  chips: ChipId[]
  resolutions: string[]
  minSeeds: number
  /** Size range in bytes, 0 = no bound */
  minSize: number
  maxSize: number
  audio?: AudioFilter
  subs?: SubsFilter
  /** Tracks read from the files of checked releases, by group key */
  probes: Record<string, { loading?: boolean; tracks?: MediaTracks; error?: string }>
  probeTracks: (g: ReleaseGroup) => Promise<void>
  /** The query the current results are for */
  searchedQuery: string
  sort: SortKey
  setFilters: (patch: Partial<Pick<State, 'chips' | 'resolutions' | 'minSeeds' | 'minSize' | 'maxSize' | 'sort' | 'audio' | 'subs'>>) => void
  /** Movie/series card for the current query */
  title: TitleInfo | null
  searchId?: string
  running: boolean
  releases: Release[]
  /** The title in other languages, searched too */
  alsoSearched: string[]
  /** Live seeders / leechers from the trackers, by info hash */
  liveSeeds: Record<string, { seeders: number; leechers: number }>
  statuses: Record<string, IndexerStatus>
  elapsedMs?: number
  setQuery: (q: string) => void
  setChips: (c: ChipId[]) => void
  runSearch: () => Promise<void>
  cancelSearch: () => void

  // grabbing
  grabs: Record<string, GrabState>
  grab: (r: Release) => Promise<void>
  grabTo: (r: Release, path?: string, selected?: number[]) => Promise<void>
  copyMagnet: (r: Release) => Promise<void>

  // data
  indexers: IndexerInfo[]
  /** Trackers with high priority */
  priorityIds: Set<string>
  torrents: TorrentInfo[]
  settings?: AppSettings
  loadIndexers: () => Promise<void>
  patchIndexer: (info: IndexerInfo) => void
  saveSettings: (patch: Partial<AppSettings>) => Promise<void>
  /** Open "where to save?" (when asking is on) and run the download with the chosen folder */
  saveRequest?: SaveRequest
  /** Before a download: show its files and/or ask for a folder (per settings), then run it */
  withSaveLocation: (title: string, run: SaveRequest['run'], preview?: SaveRequest['preview']) => Promise<void>

  lang: Lang
  update?: UpdateStatus
  toasts: Toast[]
  toast: (t: Omit<Toast, 'id'>) => void
  dismissToast: (id: number) => void
}

const grabKey = (r: Release) => `${r.indexerId}|${r.guid}`
let toastSeq = 0

export const useStore = create<State>((set, get) => ({
  page: 'search',
  setPage: (page) => set({ page }),
  openTracker: (id) => set({ page: 'trackers', focusTracker: id }),
  async passChallenge(id, name) {
    get().toast({ kind: 'info', text: t('tr.challenge.opening', { name }) })
    try {
      const res = await api.passChallenge(id)
      get().patchIndexer(res.info)
      get().toast(
        res.ok
          ? { kind: 'success', text: t('tr.challenge.ok', { name }), action: { label: t('tr.challenge.again'), run: () => void get().runSearch() } }
          : { kind: 'error', text: `${name}: ${translateError(res.message ?? '')}` },
      )
    } catch (e) {
      get().toast({ kind: 'error', text: errorText(e) })
    }
  },

  query: '',
  chips: [],
  resolutions: [],
  minSeeds: 0,
  minSize: 0,
  maxSize: 0,
  audio: undefined,
  subs: undefined,
  probes: {},
  async probeTracks(g) {
    const key = g.key
    if (get().probes[key]?.loading) return
    set((s) => ({ probes: { ...s.probes, [key]: { loading: true } } }))
    try {
      const tracks = await api.probeTracks(g.primary)
      set((s) => ({ probes: { ...s.probes, [key]: { tracks } } }))
    } catch (e) {
      set((s) => ({ probes: { ...s.probes, [key]: { error: errorText(e) } } }))
    }
  },
  searchedQuery: '',
  sort: 'relevance',
  title: null,
  setFilters: (patch) => set(patch),
  running: false,
  releases: [],
  alsoSearched: [],
  liveSeeds: {},
  statuses: {},
  setQuery: (query) => set({ query }),
  setChips: (chips) => set({ chips }),

  async runSearch() {
    const { query, searchId } = get()
    if (!query.trim()) return
    if (searchId) void api.cancelSearch(searchId)
    const id = crypto.randomUUID()
    set({ running: true, searchedQuery: query.trim(), releases: [], alsoSearched: [], liveSeeds: {}, statuses: {}, elapsedMs: undefined, searchId: id, page: 'search', title: null })
    await api.search({ searchId: id, q: query })
    void api.lookupTitle(query).then((title) => get().searchId === id && set({ title }))
  },
  cancelSearch() {
    const { searchId } = get()
    if (searchId) void api.cancelSearch(searchId)
  },

  grabs: {},
  async grab(r) {
    await get().withSaveLocation(
      r.title,
      (path, selected) => get().grabTo(r, path, selected),
      () => api.preview({ release: r }),
    )
  },
  async grabTo(r, path, selected) {
    const key = grabKey(r)
    set((s) => ({ grabs: { ...s.grabs, [key]: 'loading' } }))
    try {
      await api.download(r, path, selected)
      set((s) => ({ grabs: { ...s.grabs, [key]: 'done' } }))
      get().toast({ kind: 'success', text: t('dl.added', { title: truncate(r.title, 60) }), action: { label: t('common.show'), run: () => get().setPage('downloads') } })
    } catch (e) {
      set((s) => ({ grabs: { ...s.grabs, [key]: 'error' } }))
      get().toast({ kind: 'error', text: `${r.indexerName}: ${errorText(e)}` })
    }
  },
  async copyMagnet(r) {
    try {
      const magnet = await api.getMagnet(r)
      await navigator.clipboard.writeText(magnet)
      get().toast({ kind: 'info', text: t('dl.magnetCopied') })
    } catch (e) {
      get().toast({ kind: 'error', text: errorText(e) })
    }
  },

  indexers: [],
  priorityIds: new Set(),
  torrents: [],
  async loadIndexers() {
    set(withPriorities(await api.listIndexers()))
  },
  patchIndexer(info) {
    set((s) => withPriorities(s.indexers.map((i) => (i.id === info.id ? info : i))))
  },
  async saveSettings(patch) {
    applySettings(await api.updateSettings(patch))
  },
  async withSaveLocation(title, run, preview) {
    const s = get().settings
    const showFiles = s?.showFilesBeforeDownload !== false && !!preview
    if (s?.askWhereToSave || showFiles) set({ saveRequest: { title, run, preview: showFiles ? preview : undefined } })
    else await run()
  },

  lang: 'en',

  toasts: [],
  toast(t) {
    const id = ++toastSeq
    set((s) => ({ toasts: [...s.toasts.slice(-3), { ...t, id }] }))
    setTimeout(() => get().dismissToast(id), t.kind === 'error' ? 7000 : 4000)
  },
  dismissToast(id) {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
  },
}))

export const grabStateOf = (grabs: Record<string, GrabState>, r: Release) => grabs[grabKey(r)]

// Electron wraps errors thrown in the main process: "Error invoking remote method 'x': Error: msg"
export const errorText = (e: unknown) => translateError(String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, ''))

export interface SaveRequest {
  title: string
  /** path: chosen folder (undefined = default); selected: file indexes (undefined = all) */
  run: (path?: string, selected?: number[]) => Promise<void>
  preview?: () => Promise<TorrentPreview>
}

const withPriorities = (indexers: IndexerInfo[]) => ({ indexers, priorityIds: new Set(indexers.filter((i) => i.priority === 'high').map((i) => i.id)) })

function applySettings(settings: AppSettings) {
  const lang = resolveLang(settings.language)
  setLang(lang)
  applyTheme(settings.theme, settings.accent)
  useStore.setState({ settings, lang })
}

const truncate = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

// --- wire backend events into the store ---

api.onSearchEvent((e) => {
  const s = useStore.getState()
  if (e.searchId !== s.searchId) return
  if (e.type === 'results') useStore.setState({ releases: [...s.releases, ...e.releases.map((r) => withLiveSeeds(r, s.liveSeeds))] })
  else if (e.type === 'seeds') {
    const liveSeeds = { ...s.liveSeeds, ...e.stats }
    useStore.setState({ liveSeeds, releases: s.releases.map((r) => withLiveSeeds(r, liveSeeds)) })
  }
  else if (e.type === 'variants') useStore.setState({ alsoSearched: e.names })
  else if (e.type === 'status') useStore.setState({ statuses: { ...s.statuses, [e.status.indexerId]: e.status } })
  else if (e.type === 'done') {
    useStore.setState({ running: false, elapsedMs: e.elapsedMs })
    void s.loadIndexers()
  }
})

api.onTorrents((torrents) => useStore.setState({ torrents }))
api.onAskSave(({ magnet, torrent, name }) =>
  void useStore.getState().withSaveLocation(
    name,
    async (path, selected) => {
      if (torrent) await api.addTorrentFile(torrent, path, selected)
      else if (magnet) await api.addMagnet(magnet, path, selected)
    },
    () => api.preview(torrent ? { torrent } : { magnet }),
  ),
)
api.onIndexersChanged(() => void useStore.getState().loadIndexers())
api.onUpdateStatus((update) => useStore.setState({ update }))
api.onNavigate((page) => useStore.setState({ page }))
void api.updateStatus().then((update) => useStore.setState({ update }))

void api.getSettings().then(applySettings)
void api.listTorrents().then((torrents) => useStore.setState({ torrents }))
void useStore.getState().loadIndexers()
