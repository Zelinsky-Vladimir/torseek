import { useEffect, useMemo, useState } from 'react'
import { File, FileVideo, Folder, FolderOpen, Loader2 } from 'lucide-react'
import type { TorrentPreview } from '../../../shared/api'
import { api } from '../api'
import { t } from '../i18n'
import { cx, formatBytes } from '../format'
import { errorText, useStore } from '../store'
import { Button } from '../ui'

// Before a download starts: which files it will fetch (with checkboxes to skip some) and,
// if asking is on, where to save. A magnet's file list arrives from a peer, so it loads
// for a moment; "Download everything" doesn't wait for it.

const VIDEO = /\.(mkv|mp4|avi|m4v|mov|ts|m2ts|wmv|webm)$/i
const SAMPLE = /(^|[\\/._ -])sample([\\/._ -]|$)/i

export function SaveDialog() {
  const { saveRequest, settings, saveSettings, toast } = useStore()
  const [path, setPath] = useState<string | null>(null)
  const [always, setAlways] = useState(false)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<TorrentPreview | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<number>>(new Set())

  // Load the file list for this request; samples start unticked
  useEffect(() => {
    setPreview(null)
    setPreviewError(null)
    if (!saveRequest?.preview) return
    let live = true
    saveRequest
      .preview()
      .then((p) => {
        if (!live) return
        setPreview(p)
        const wanted = p.files.filter((f) => !(p.files.length > 1 && SAMPLE.test(f.path))).map((f) => f.index)
        setSelected(new Set(wanted.length ? wanted : p.files.map((f) => f.index)))
      })
      .catch((e) => live && setPreviewError(errorText(e)))
    return () => {
      live = false
    }
  }, [saveRequest])

  const files = useMemo(() => [...(preview?.files ?? [])].sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true })), [preview])
  const total = files.reduce((n, f) => n + f.length, 0)
  const chosen = files.filter((f) => selected.has(f.index)).reduce((n, f) => n + f.length, 0)

  if (!saveRequest || !settings) return null

  const askFolder = settings.askWhereToSave
  const folder = path ?? settings.downloadDir
  const recent = [settings.downloadDir, ...(settings.recentDirs ?? [])].filter((p, i, a) => a.indexOf(p) === i).slice(0, 5)
  const close = () => {
    setPath(null)
    setAlways(false)
    setBusy(false)
    useStore.setState({ saveRequest: undefined })
  }
  const start = async (all = false) => {
    if (!all && preview && selected.size === 0) return
    setBusy(true)
    try {
      if (always) await saveSettings({ downloadDir: folder, askWhereToSave: false })
      const run = saveRequest.run
      // Everything ticked (or no list): no selection, so files added later aren't excluded
      const pick = !all && preview && selected.size < preview.files.length ? [...selected] : undefined
      close()
      await run(askFolder ? folder : undefined, pick)
    } catch (e) {
      toast({ kind: 'error', text: errorText(e) })
      close()
    }
  }
  const toggle = (i: number) => {
    const next = new Set(selected)
    if (next.has(i)) next.delete(i)
    else next.add(i)
    setSelected(next)
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/50 backdrop-blur-[2px]" onClick={close}>
      <div
        className="flex max-h-[85vh] w-[600px] flex-col rounded-2xl border border-line bg-panel p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') close()
          if (e.key === 'Enter' && (e.target as HTMLElement).tagName !== 'INPUT') void start()
        }}
      >
        <div className="text-[15px] font-semibold">{saveRequest.preview ? t('save.filesTitle') : t('save.title')}</div>
        <div className="mt-1 truncate text-[13px] text-muted" title={saveRequest.title}>
          {saveRequest.title}
        </div>

        {saveRequest.preview && (
          <div className="mt-4 flex min-h-0 flex-col">
            {!preview && !previewError && (
              <div className="flex items-center gap-2.5 rounded-lg border border-line px-3 py-6 text-[13px] text-muted">
                <Loader2 className="size-4 animate-spin" />
                {t('save.loadingFiles')}
              </div>
            )}
            {previewError && <div className="rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-[12.5px] text-warn">{t('save.filesFailed', { error: previewError })}</div>}
            {preview && (
              <>
                <div className="mb-1.5 flex items-center gap-3 text-[12px] text-muted">
                  <span className="tabular-nums">{t('save.selectedSize', { n: selected.size, total: files.length, size: formatBytes(chosen), all: formatBytes(total) })}</span>
                  {files.length > 1 && (
                    <span className="ml-auto flex gap-3">
                      <button className="hover:text-fg" onClick={() => setSelected(new Set(files.map((f) => f.index)))}>
                        {t('dl.selectAll')}
                      </button>
                      {files.some((f) => VIDEO.test(f.path)) && (
                        <button className="hover:text-fg" onClick={() => setSelected(new Set(files.filter((f) => VIDEO.test(f.path) && !SAMPLE.test(f.path)).map((f) => f.index)))}>
                          {t('save.onlyVideo')}
                        </button>
                      )}
                      <button className="hover:text-fg" onClick={() => setSelected(new Set())}>
                        {t('dl.selectNone')}
                      </button>
                    </span>
                  )}
                </div>
                <div className="max-h-64 min-h-0 overflow-y-auto rounded-lg border border-line bg-bg/60 py-1">
                  {files.map((f) => {
                    const on = selected.has(f.index)
                    const Icon = VIDEO.test(f.path) ? FileVideo : File
                    return (
                      <label key={f.index} className="flex cursor-pointer items-center gap-2.5 px-3 py-1.5 text-[12.5px] hover:bg-hover/60">
                        <input type="checkbox" checked={on} onChange={() => toggle(f.index)} className="size-3.5 shrink-0 accent-[var(--color-accent)]" />
                        <Icon className={cx('size-3.5 shrink-0', on ? 'text-muted' : 'text-faint')} />
                        <span className={cx('min-w-0 flex-1 truncate selectable', !on && 'text-faint line-through')} title={f.path}>
                          {f.path}
                        </span>
                        <span className="shrink-0 tabular-nums text-faint">{formatBytes(f.length)}</span>
                      </label>
                    )
                  })}
                </div>
              </>
            )}
          </div>
        )}

        {askFolder && (
          <>
            <div className="mt-4 text-[12px] font-medium text-muted">{t('save.folder')}</div>
            <div className="mt-1.5 space-y-1">
              {recent.map((p) => (
                <button
                  key={p}
                  onClick={() => setPath(p)}
                  className={cx('flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-[13px]', folder === p ? 'border-accent bg-accent/10' : 'border-line hover:bg-hover')}
                >
                  <Folder className={cx('size-4 shrink-0', folder === p ? 'text-accent' : 'text-faint')} />
                  <span className="min-w-0 flex-1 truncate" title={p}>
                    {p}
                  </span>
                  {p === settings.downloadDir && <span className="shrink-0 text-[11.5px] text-faint">{t('save.default')}</span>}
                </button>
              ))}
              {!recent.includes(folder) && (
                <div className="flex items-center gap-2.5 rounded-lg border border-accent bg-accent/10 px-3 py-2 text-[13px]">
                  <Folder className="size-4 shrink-0 text-accent" />
                  <span className="min-w-0 flex-1 truncate">{folder}</span>
                </div>
              )}
            </div>
            <div className="mt-2 flex items-center justify-between">
              <Button
                size="sm"
                variant="ghost"
                icon={<FolderOpen className="size-3.5" />}
                onClick={async () => {
                  const picked = await api.chooseFolder(folder)
                  if (picked) setPath(picked)
                }}
              >
                {t('save.other')}
              </Button>
              <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-muted">
                <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} className="size-3.5 accent-[var(--color-accent)]" />
                {t('save.dontAsk')}
              </label>
            </div>
          </>
        )}

        <div className="mt-5 flex items-center justify-end gap-2">
          {saveRequest.preview && !preview && (
            <Button variant="ghost" className="mr-auto" onClick={() => void start(true)}>
              {t('save.downloadAll')}
            </Button>
          )}
          <Button variant="ghost" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={busy} disabled={!!saveRequest.preview && !preview && !previewError} onClick={() => void start(!preview)} autoFocus>
            {preview ? t('save.downloadSize', { size: formatBytes(chosen) }) : t('save.download')}
          </Button>
        </div>
      </div>
    </div>
  )
}
