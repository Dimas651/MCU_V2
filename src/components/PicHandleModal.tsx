import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Search,
  Trash2,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import type { StoreEntry } from '../types/mcu';

export interface PicHandleProfile {
  name: string;
  storeNames: string[]; // normalized uppercase store names so handles persist across months
  updatedAt: number;
}

export const PIC_PROFILES_STORAGE_KEY = 'mcu_pic_profiles_v1';
export const ACTIVE_PIC_STORAGE_KEY = 'mcu_active_pic_v1';

export function normalizeStoreHandleKey(name?: string): string {
  return String(name || '')
    .toLowerCase()
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

export function loadPicProfiles(): PicHandleProfile[] {
  try {
    const raw = localStorage.getItem(PIC_PROFILES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (p): p is PicHandleProfile =>
          Boolean(p) &&
          typeof p.name === 'string' &&
          p.name.trim().length > 0 &&
          Array.isArray(p.storeNames)
      )
      .map((p) => ({
        name: p.name.trim(),
        storeNames: Array.from(
          new Set(
            p.storeNames
              .map((sn) => normalizeStoreHandleKey(String(sn || '')))
              .filter(Boolean)
          )
        ),
        updatedAt: typeof p.updatedAt === 'number' ? p.updatedAt : Date.now(),
      }));
  } catch {
    return [];
  }
}

export function savePicProfiles(profiles: PicHandleProfile[]): void {
  try {
    localStorage.setItem(PIC_PROFILES_STORAGE_KEY, JSON.stringify(profiles));
  } catch {
    // ignore storage errors
  }
}

export function loadActivePicName(): string {
  try {
    return String(localStorage.getItem(ACTIVE_PIC_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function saveActivePicName(name: string): void {
  try {
    if (name.trim()) {
      localStorage.setItem(ACTIVE_PIC_STORAGE_KEY, name.trim());
    } else {
      localStorage.removeItem(ACTIVE_PIC_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

interface PicHandleModalProps {
  isOpen: boolean;
  stores: StoreEntry[];
  profiles: PicHandleProfile[];
  activePicName: string;
  onSaveProfile: (profile: PicHandleProfile) => void;
  onDeleteProfile: (picName: string) => void;
  onClose: () => void;
}

const normalizeRegion = (raw?: string) => {
  const r = String(raw || '').trim().toUpperCase();
  return r || 'LAINNYA';
};

const formatRegionLabel = (key: string) => {
  if (key === 'LAINNYA') return 'Tanpa Region';
  return key.toLowerCase().replace(/\b\w/g, (ch) => ch.toUpperCase());
};

export function PicHandleModal({
  isOpen,
  stores,
  profiles,
  activePicName,
  onSaveProfile,
  onDeleteProfile,
  onClose,
}: PicHandleModalProps) {
  const [editingKey, setEditingKey] = useState<string>('');
  const [nameInput, setNameInput] = useState('');
  const [selectedSet, setSelectedSet] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [viewRegion, setViewRegion] = useState<string>('ALL');
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSearch('');
    setViewRegion('ALL');
    setFormError(null);

    const existing = profiles.find(
      (p) => p.name.toLowerCase() === activePicName.toLowerCase()
    );
    if (existing) {
      setEditingKey(existing.name.toLowerCase());
      setNameInput(existing.name);
      setSelectedSet(new Set(existing.storeNames));
    } else {
      setEditingKey('__NEW__');
      setNameInput('');
      setSelectedSet(new Set());
    }
  }, [isOpen, profiles, activePicName]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const regionKeys = useMemo(() => {
    const set = new Set<string>();
    for (const s of stores) set.add(normalizeRegion(s.region));
    return Array.from(set).sort((a, b) => {
      if (a === 'LAINNYA') return 1;
      if (b === 'LAINNYA') return -1;
      return a.localeCompare(b, undefined, { numeric: true });
    });
  }, [stores]);

  const filteredStores = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...stores]
      .filter((s) => {
        if (viewRegion !== 'ALL' && normalizeRegion(s.region) !== viewRegion) {
          return false;
        }
        if (
          q &&
          !s.name.toLowerCase().includes(q) &&
          !(s.region || '').toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort(
        (a, b) =>
          normalizeRegion(a.region).localeCompare(normalizeRegion(b.region), undefined, {
            numeric: true,
          }) || a.name.localeCompare(b.name)
      );
  }, [stores, search, viewRegion]);

  if (!isOpen) return null;

  const handleLoadProfile = (profile: PicHandleProfile) => {
    setEditingKey(profile.name.toLowerCase());
    setNameInput(profile.name);
    setSelectedSet(new Set(profile.storeNames));
    setFormError(null);
  };

  const handleStartNew = () => {
    setEditingKey('__NEW__');
    setNameInput('');
    setSelectedSet(new Set());
    setFormError(null);
  };

  const toggleStore = (storeName: string) => {
    const key = normalizeStoreHandleKey(storeName);
    setSelectedSet((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    setFormError(null);
  };

  const selectRegionStores = (regionKey: string) => {
    setSelectedSet((prev) => {
      const next = new Set(prev);
      for (const s of stores) {
        if (normalizeRegion(s.region) === regionKey) {
          next.add(normalizeStoreHandleKey(s.name));
        }
      }
      return next;
    });
    setFormError(null);
  };

  const matchedSelectedCount = stores.filter((s) =>
    selectedSet.has(normalizeStoreHandleKey(s.name))
  ).length;

  const handleSubmit = () => {
    const cleanName = nameInput.trim();
    if (!cleanName) {
      setFormError('Silakan masukkan nama kamu terlebih dahulu.');
      return;
    }
    if (selectedSet.size === 0) {
      setFormError('Pilih minimal 1 store handle.');
      return;
    }
    onSaveProfile({
      name: cleanName,
      storeNames: Array.from(selectedSet),
      updatedAt: Date.now(),
    });
    onClose();
  };

  const existingEditingProfile =
    editingKey !== '__NEW__'
      ? profiles.find((p) => p.name.toLowerCase() === editingKey) || null
      : null;

  return (
    <div
      className="fixed inset-0 z-[360] bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pic-handle-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[90dvh] bg-white border border-slate-200 rounded-2xl shadow-xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-4 sm:px-5 py-3.5 bg-[#0b1220] text-white shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-600/90 flex items-center justify-center shrink-0">
              <UserCheck className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="pic-handle-title"
                className="text-sm sm:text-base font-bold truncate"
              >
                Nama PIC &amp; Store Handle
              </h2>
              <p className="text-[11px] text-slate-300 truncate">
                Peta Kesehatan &amp; scan akan otomatis fokus ke store peganganmu.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="min-h-[34px] min-w-[34px] rounded-lg bg-slate-800 hover:bg-slate-700 inline-flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Saved profiles switcher */}
          {profiles.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-500">
                Profil tersimpan di browser ini
              </div>
              <div className="flex flex-wrap gap-1.5">
                {profiles.map((p) => {
                  const isActive = editingKey === p.name.toLowerCase();
                  return (
                    <button
                      key={p.name}
                      type="button"
                      onClick={() => handleLoadProfile(p)}
                      className={`min-h-[32px] px-3 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                        isActive
                          ? 'bg-blue-600 border-blue-600 text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {p.name} ({p.storeNames.length})
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={handleStartNew}
                  className={`min-h-[32px] px-3 py-1 rounded-lg text-xs font-semibold border inline-flex items-center gap-1 transition-colors ${
                    editingKey === '__NEW__'
                      ? 'bg-[#0b1220] border-[#0b1220] text-white'
                      : 'bg-white border-dashed border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Nama Baru</span>
                </button>
              </div>
            </div>
          )}

          {/* Name input */}
          <div className="space-y-1.5">
            <label
              htmlFor="pic-name-input"
              className="block text-xs font-bold text-slate-800"
            >
              Nama Kamu (PIC)
            </label>
            <input
              id="pic-name-input"
              type="text"
              value={nameInput}
              onChange={(e) => {
                setNameInput(e.target.value);
                setFormError(null);
              }}
              placeholder="Contoh: Dimas"
              className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 text-sm text-slate-900 outline-none focus:border-blue-500"
            />
          </div>

          {/* Store picker controls */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-800">
                Pilih Store Handle{' '}
                <span className="font-mono-tabular text-blue-700">
                  ({matchedSelectedCount}/{stores.length} terpilih)
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {regionKeys.map((rk) => (
                  <button
                    key={rk}
                    type="button"
                    onClick={() => selectRegionStores(rk)}
                    className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-[11px] font-semibold text-slate-700 transition-colors"
                  >
                    + {formatRegionLabel(rk)}
                  </button>
                ))}
                {selectedSet.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedSet(new Set())}
                    className="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-[11px] font-semibold text-rose-700 transition-colors"
                  >
                    Kosongkan
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari nama store..."
                  className="w-full min-h-[36px] pl-8 pr-3 py-1 rounded-lg border border-slate-300 text-xs outline-none focus:border-blue-500"
                />
              </div>
              {regionKeys.length > 1 && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setViewRegion('ALL')}
                    className={`min-h-[36px] px-2.5 rounded-lg text-xs font-semibold border ${
                      viewRegion === 'ALL'
                        ? 'bg-[#0b1220] border-[#0b1220] text-white'
                        : 'bg-white border-slate-300 text-slate-700'
                    }`}
                  >
                    Semua
                  </button>
                  {regionKeys.map((rk) => (
                    <button
                      key={rk}
                      type="button"
                      onClick={() => setViewRegion(rk)}
                      className={`min-h-[36px] px-2.5 rounded-lg text-xs font-semibold border ${
                        viewRegion === rk
                          ? 'bg-[#0b1220] border-[#0b1220] text-white'
                          : 'bg-white border-slate-300 text-slate-700'
                      }`}
                    >
                      {formatRegionLabel(rk)}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Store checklist grid */}
            <div className="border border-slate-200 rounded-xl p-2 bg-slate-50/70 max-h-[300px] overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {filteredStores.length === 0 ? (
                <div className="col-span-full py-6 text-center text-xs text-slate-500">
                  Store tidak ditemukan.
                </div>
              ) : (
                filteredStores.map((st) => {
                  const key = normalizeStoreHandleKey(st.name);
                  const checked = selectedSet.has(key);
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => toggleStore(st.name)}
                      className={`min-h-[40px] px-3 py-1.5 rounded-lg border text-left flex items-center justify-between gap-2 transition-colors ${
                        checked
                          ? 'bg-blue-50 border-blue-400 text-blue-950'
                          : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold truncate">
                          {st.name}
                        </div>
                        {st.region && (
                          <div className="text-[10px] text-slate-500 font-medium">
                            {formatRegionLabel(normalizeRegion(st.region))}
                          </div>
                        )}
                      </div>
                      <span
                        className={`w-5 h-5 rounded-md border inline-flex items-center justify-center shrink-0 ${
                          checked
                            ? 'bg-blue-600 border-blue-600 text-white'
                            : 'bg-white border-slate-300'
                        }`}
                      >
                        {checked && <Check className="w-3.5 h-3.5" />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {formError && (
            <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-800 font-medium">
              {formError}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div>
            {existingEditingProfile && (
              <button
                type="button"
                onClick={() => {
                  onDeleteProfile(existingEditingProfile.name);
                  onClose();
                }}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Hapus Profil</span>
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] px-4 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              className="min-h-[38px] px-4 py-1.5 rounded-xl bg-[#0b1220] hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Simpan &amp; Tampilkan ({selectedSet.size})</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
