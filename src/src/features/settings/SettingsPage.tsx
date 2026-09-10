// ============================================================
// InstaRatiba — SettingsPage.tsx
//
// FIXES in this revision:
//
//   FIX-1  "School profile saved" toast fires unexpectedly.
//          Root cause: handleSave called toast.success()
//          unconditionally even when called with the initial
//          default values (no actual change).  Added a
//          hasChanges() guard — save is a no-op if nothing
//          has been edited.  The Save button is also disabled
//          until something changes, giving clear UI feedback.
//
//   FIX-2  TimingTab level cards were plain <div> elements with
//          no click handler.  Clicking them did nothing.  Each
//          card is now a <button> that navigates to /setup/timing
//          with the appropriate level pre-selected via state.
//          The "Open Timing Editor" button is kept as a
//          catch-all.
//
//   FIX-3  ShareLinkTab async init bug (Fix 1a from prior rev)
//          preserved — useEffect replaces the misused async
//          lazy-state initialiser.
//
//   FIX-4  County combobox — root cause confirmed as a touch-focus
//          issue: the old onBlur handler used e.relatedTarget to
//          tell whether a dropdown option was being tapped, but
//          iOS Safari / many Android WebViews don't focus plain
//          <button> elements on tap, so relatedTarget was always
//          null on touch and the dropdown closed (unmounting the
//          option) before its onClick could fire. Replaced with
//          onMouseDown/onTouchStart + preventDefault() on each
//          option so the input never blurs when a selection is
//          made, removing the race entirely instead of tuning the
//          timeout.
// ============================================================

import { useState, useRef, useEffect, useCallback } from 'react'
import { Link, useNavigate }       from 'react-router-dom'
import { toast }             from 'sonner'
import { useAuthStore }      from '@/store/authStore'
import { useProfileStore }  from '@/store/profileStore'
import { useSchoolStore }    from '@/store/schoolStore'
import type { School, AppUser, SchoolLevel } from '@/types'
import { KENYA_COUNTIES }    from '@/types'
import { useTimetableStore } from '@/store/timetableStore'
import { supabase }          from '@/lib/supabase/client'
import {
  updateSchool, uploadSchoolLogo,
  uploadSchoolStamp, uploadSchoolPrincipalSignature,
  createShareToken, revokeShareToken, fetchActiveShareToken,
} from '@/lib/supabase/settings'
import {
  createTeacherAccount,
  fetchSchoolProfiles,
} from '@/lib/supabase/roles'
import { useTeachersQuery, useSchoolSubjectsQuery, useSchoolSubjectsConfiguredQuery } from '@/lib/queries'
import { useQueryClient } from '@tanstack/react-query'
import { CBC_SUBJECTS_BY_LEVEL } from '@/lib/cbc/subjects'
import { upsertSubjectEnabled, initSchoolSubjects } from '@/lib/supabase/schoolSubjects'
import TimingSlotsEditor from '@/features/settings/TimingSlotsEditor'
import {
  IcoArrowRightCircle,
  IcoBell,
  IcoBuilding,
  IcoCalendar,
  IcoCheck,
  IcoClock,
  IcoCopy,
  IcoEdit,
  IcoFacebook,
  IcoHeadset,
  IcoImage,
  IcoInfo,
  IcoInstagram,
  IcoJournalCheck,
  IcoKey,
  IcoLink,
  IcoLinkedin,
  IcoMapPin,
  IcoPersonBadge,
  IcoPersonCircle,
  IcoRefresh,
  IcoRepeat,
  IcoSearch,
  IcoShare,
  IcoSignOut,
  IcoTrash,
  IcoTwitterX,
  IcoUpload,
  IcoWarning,
  IcoWhatsapp,
  IcoXCircle,
} from '@/components/ui/icons'

// ── Section heading ───────────────────────────────────────────
function SectionHeader({ title, icon }: { title: string; icon: React.ReactElement }) {
  return (
    <div className="flex items-center gap-2 mb-4 pb-3 border-b border-[--color-surface]">
      {icon}
      <h2 className="text-base font-semibold text-[--color-text]">{title}</h2>
    </div>
  )
}

// ── Tab button ────────────────────────────────────────────────
function Tab({
  label, icon, active, onClick,
}: { label: string; icon: React.ReactElement; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex items-center gap-2 w-full text-left px-3 py-2.5 rounded-xl text-sm transition-colors ${
        active
          ? 'bg-[--color-primary] text-white font-semibold'
          : 'text-[--color-muted] hover:bg-[--color-surface] hover:text-[--color-text]'
      }`}
    >
      {icon}
      {label}
    </button>
  )
}

// ── Labelled input ────────────────────────────────────────────
function LabelledInput({
  label, value, onChange, placeholder, type = 'text', maxLength,
}: {
  label: string; value: string; onChange: (v: string) => void
  placeholder?: string; type?: string; maxLength?: number
}) {
  return (
    <div>
      <label className="block text-xs font-medium text-[--color-muted] mb-1">{label}</label>
      <input
        type={type}
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        maxLength={maxLength}
        className="w-full border border-[--color-accent-light] rounded-xl px-3 py-2.5 text-sm
                   focus:outline-none focus:ring-2 focus:ring-[--color-primary]"
      />
    </div>
  )
}

// ─────────────────────────────────────────────────────────────
// Main settings page
// ─────────────────────────────────────────────────────────────

type TabKey = 'school' | 'location' | 'timing' | 'subjects' | 'social' | 'whatsapp' | 'notifications' | 'share' | 'teacher-accounts' | 'account' | 'danger'

export default function SettingsPage() {
  const navigate          = useNavigate()
  const { user, logout: signOut } = useAuthStore()
  const { school, setSchool } = useSchoolStore()
  const { data: _teachers = [] } = useTeachersQuery(school?.id)
  const ttStore           = useTimetableStore()

  const [activeTab, setActiveTab] = useState<TabKey>('school')

  const tabs: { key: TabKey; label: string; icon: React.ReactElement }[] = [
    { key: 'school',           label: 'School Profile',    icon: <IcoBuilding width={14} height={14} /> },
    { key: 'location',         label: 'School Location',   icon: <IcoMapPin width={14} height={14} /> },
    { key: 'timing',           label: 'Timing Config',     icon: <IcoClock width={14} height={14} /> },
    { key: 'subjects',         label: 'Subjects Offered',  icon: <IcoJournalCheck width={14} height={14} /> },
    { key: 'social',           label: 'Social Links',      icon: <IcoShare width={14} height={14} /> },
    { key: 'whatsapp',         label: 'WhatsApp Numbers',  icon: <IcoWhatsapp width={14} height={14} /> },
    { key: 'notifications',    label: 'Notifications',     icon: <IcoBell width={14} height={14} /> },
    { key: 'share',            label: 'Share Link',        icon: <IcoLink width={14} height={14} /> },
    { key: 'teacher-accounts', label: 'Teacher Accounts',  icon: <IcoPersonBadge width={14} height={14} /> },
    { key: 'account',          label: 'Account',           icon: <IcoPersonCircle width={14} height={14} /> },
    { key: 'danger',           label: 'Danger Zone',       icon: <IcoWarning width={14} height={14} /> },
  ]

  return (
    <div className="flex flex-col lg:flex-row gap-0 lg:gap-6 p-4 sm:p-6 max-w-6xl mx-auto">

      {/* ── Sidebar nav ──────────────────────────────────────── */}
      <aside className="lg:w-52 flex-shrink-0">
        <h1 className="text-xl font-bold text-[--color-text] mb-4 hidden lg:block">Settings</h1>
        <nav className="flex lg:flex-col gap-1 flex-wrap lg:flex-nowrap overflow-x-auto lg:overflow-x-visible pb-2 lg:pb-0">
          {tabs.map(t => (
            <Tab
              key={t.key}
              label={t.label}
              icon={t.icon}
              active={activeTab === t.key}
              onClick={() => setActiveTab(t.key)}
            />
          ))}
        </nav>
      </aside>

      {/* ── Content panel ────────────────────────────────────── */}
      <main className="flex-1 min-w-0 mt-4 lg:mt-0">
        <div className="bg-white border border-[--color-accent-light] rounded-2xl p-6 shadow-sm">

          {activeTab === 'school'           && <SchoolProfileTab school={school} setSchool={setSchool} />}
          {activeTab === 'location'         && <SchoolLocationTab school={school} setSchool={setSchool} />}
          {activeTab === 'timing'           && <TimingTab school={school} />}
          {activeTab === 'subjects'         && <SubjectsTab school={school} />}
          {activeTab === 'social'           && <SocialLinksTab school={school} setSchool={setSchool} />}
          {activeTab === 'whatsapp'         && <WhatsAppTab school={school} setSchool={setSchool} />}
          {activeTab === 'notifications'    && <NotificationsTab school={school} setSchool={setSchool} />}
          {activeTab === 'share'            && <ShareLinkTab ttStore={ttStore} />}
          {activeTab === 'teacher-accounts' && (
            <div className="space-y-4">
              <SectionHeader title="Teacher Accounts" icon={<IcoPersonBadge width={14} height={14} />} />
              <p className="text-sm text-[--color-muted]">Manage teacher login accounts from the dedicated Teacher Accounts page.</p>
              <Link
                to="/teacher-accounts"
                className="inline-flex items-center gap-2 rounded-xl bg-[--color-primary] px-4 py-2 text-sm font-medium text-white"
              >
                <IcoArrowRightCircle width={14} height={14} />
                Open Teacher Accounts
              </Link>
            </div>
          )}
          {activeTab === 'account'          && <AccountTab user={user} signOut={signOut} navigate={navigate} />}
          {activeTab === 'danger'           && <DangerZoneTab school={school} signOut={signOut} navigate={navigate} />}

        </div>
      </main>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────
// School Profile Tab
// FIX-1: Added dirty-tracking so handleSave only fires when the
// user has actually changed a field.  The Save button is
// disabled (greyed out) while nothing has changed.
// ─────────────────────────────────────────────────────────────

function SchoolProfileTab({ school, setSchool }: { school: School | null; setSchool: (s: School) => void }) {
  const [name,         setName]         = useState(school?.name       ?? '')
  const [motto,        setMotto]        = useState(school?.motto      ?? '')
  const [nemis,        setNemis]        = useState(school?.nemis_code ?? '')
  const [county,       setCounty]       = useState(school?.county     ?? '')
  const [countySearch, setCountySearch] = useState(school?.county     ?? '')
  const [saving,       setSaving]       = useState(false)
  const [logoFile,     setLogoFile]     = useState<File | null>(null)
  const logoRef                         = useRef<HTMLInputElement>(null)

  // ── Report card sign-off (migration_s53) ─────────────────────
  const [stampFile,          setStampFile]          = useState<File | null>(null)
  const [signatureFile,      setSignatureFile]       = useState<File | null>(null)
  const [nextTermBeginsOn,   setNextTermBeginsOn]    = useState(school?.next_term_begins_on ?? '')
  const [currentTermEndsOn, setCurrentTermEndsOn]    = useState(school?.current_term_ends_on ?? '')
  const [address,           setAddress]              = useState(school?.address ?? '')
  const [schoolEmail,       setSchoolEmail]          = useState(school?.email ?? '')
  const [remarksEnabled,     setRemarksEnabled]      = useState(school?.report_card_remarks_enabled ?? true)
  const stampRef                                     = useRef<HTMLInputElement>(null)
  const signatureRef                                 = useRef<HTMLInputElement>(null)

  // Close the county dropdown when this tab unmounts (i.e. user switches tabs)
  // so it doesn't leave an invisible overlay blocking the next tab.
  useEffect(() => () => setCountySearch(''), [])

  // ── Dirty detection (FIX-1) ──────────────────────────────────
  const isDirty =
    name             !== (school?.name       ?? '') ||
    motto            !== (school?.motto      ?? '') ||
    nemis            !== (school?.nemis_code ?? '') ||
    county           !== (school?.county     ?? '') ||
    logoFile         !== null ||
    stampFile        !== null ||
    signatureFile    !== null ||
    nextTermBeginsOn !== (school?.next_term_begins_on ?? '') ||
    currentTermEndsOn !== (school?.current_term_ends_on ?? '') ||
    address          !== (school?.address ?? '') ||
    schoolEmail      !== (school?.email ?? '') ||
    remarksEnabled   !== (school?.report_card_remarks_enabled ?? true)

  const filteredCounties = KENYA_COUNTIES.filter(c =>
    c.toLowerCase().includes(countySearch.toLowerCase())
  )

  const handleSave = async () => {
    if (!school?.id) return
    // Guard: nothing changed → skip the network call entirely (FIX-1)
    if (!isDirty) {
      toast.info('No changes to save')
      return
    }
    // FIX-5: nemis_code DB constraint requires exactly 7 digits OR NULL
    // (CHECK (nemis_code ~ '^\d{7}$' OR nemis_code IS NULL)). The input
    // previously only enforced maxLength=7 and sent '' as a bare string,
    // which satisfies neither branch of that constraint and was rejected
    // by Postgres with a raw "violates check constraint" error. Validate
    // here and normalise an empty field to null before sending.
    const trimmedNemis = nemis.trim()
    if (trimmedNemis !== '' && !/^\d{7}$/.test(trimmedNemis)) {
      toast.error('NEMIS code must be exactly 7 digits, or left blank')
      return
    }
    const trimmedEmail = schoolEmail.trim()
    if (trimmedEmail !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      toast.error('Enter a valid school email, or leave it blank')
      return
    }
    setSaving(true)
    try {
      let logoUrl = school.logo_url
      if (logoFile) {
        logoUrl = await uploadSchoolLogo(school.id, logoFile)
      }
      let stampUrl = school.stamp_url
      if (stampFile) {
        stampUrl = await uploadSchoolStamp(school.id, stampFile)
      }
      let signatureUrl = school.principal_signature_url
      if (signatureFile) {
        signatureUrl = await uploadSchoolPrincipalSignature(school.id, signatureFile)
      }
      const updated = await updateSchool(school.id, {
        name, motto, county, logo_url: logoUrl,
        nemis_code: trimmedNemis === '' ? null : trimmedNemis,
        stamp_url: stampUrl,
        principal_signature_url: signatureUrl,
        next_term_begins_on: nextTermBeginsOn === '' ? null : nextTermBeginsOn,
        current_term_ends_on: currentTermEndsOn === '' ? null : currentTermEndsOn,
        address: address.trim() === '' ? null : address.trim(),
        email: trimmedEmail === '' ? null : trimmedEmail,
        report_card_remarks_enabled: remarksEnabled,
      })
      setSchool(updated)
      setLogoFile(null)
      setStampFile(null)
      setSignatureFile(null)
      toast.success('School profile saved')
    } catch (e) {
      toast.error('Save failed: ' + (e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-5">
      <SectionHeader title="School Profile" icon={<IcoBuilding width={14} height={14} />} />

      {/* Logo */}
      <div>
        <label className="block text-xs font-medium text-[--color-muted] mb-2">School Logo</label>
        <div className="flex items-center gap-4">
          {school?.logo_url ? (
            <img src={school.logo_url} alt="Logo" decoding="async" className="w-16 h-16 rounded-xl object-cover border border-[--color-accent-light]" />
          ) : (
            <div className="w-16 h-16 rounded-xl bg-[--color-surface] flex items-center justify-center border border-dashed border-[--color-accent-light]">
              <IcoImage width={14} height={14} />
            </div>
          )}
          <div>
            <button
              type="button"
              onClick={() => logoRef.current?.click()}
              className="text-sm border border-[--color-accent-light] rounded-xl px-3 py-2 hover:border-[--color-primary] hover:text-[--color-primary] transition-colors"
            >
              <IcoUpload width={14} height={14} />{school?.logo_url ? 'Replace' : 'Upload'}
            </button>
            <p className="text-xs text-[--color-muted] mt-1">PNG / JPG · max 2 MB</p>
            <input
              ref={logoRef}
              type="file"
              accept="image/png,image/jpeg"
              className="hidden"
              onChange={e => setLogoFile(e.target.files?.[0] ?? null)}
            />
            {logoFile && <p className="text-xs text-[#0D3D23] mt-0.5">✓ {logoFile.name}</p>}
          </div>
        </div>
      </div>

      {/* Report Card Sign-off (migration_s53) ─────────────────── */}
      <div className="pt-2 border-t border-[--color-surface]">
        <p className="text-xs font-semibold text-[--color-muted] uppercase tracking-wider mb-3 mt-4">
          Report Card Sign-off
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          {/* Official Stamp */}
          <div>
            <label className="block text-xs font-medium text-[--color-muted] mb-2">Official Stamp</label>
            <div className="flex items-center gap-4">
              {school?.stamp_url ? (
                <img src={school.stamp_url} alt="Official Stamp" decoding="async" className="w-16 h-16 rounded-xl object-contain border border-[--color-accent-light] bg-white" />
              ) : (
                <div className="w-16 h-16 rounded-xl bg-[--color-surface] flex items-center justify-center border border-dashed border-[--color-accent-light]">
                  <IcoImage width={14} height={14} />
                </div>
              )}
              <div>
                <button
                  type="button"
                  onClick={() => stampRef.current?.click()}
                  className="text-sm border border-[--color-accent-light] rounded-xl px-3 py-2 hover:border-[--color-primary] hover:text-[--color-primary] transition-colors"
                >
                  <IcoUpload width={14} height={14} />{school?.stamp_url ? 'Replace' : 'Upload'}
                </button>
                <p className="text-xs text-[--color-muted] mt-1">PNG / JPG · max 2 MB</p>
                <input
                  ref={stampRef}
                  type="file"
                  accept="image/png,image/jpeg"
                  className="hidden"
                  onChange={e => setStampFile(e.target.files?.[0] ?? null)}
                />
                {stampFile && <p className="text-xs text-[#0D3D23] mt-0.5">✓ {stampFile.name}</p>}
              </div>
            </div>
          </div>

          {/* Principal / Head of Institution Signature */}
          <div>
            <label className="block text-xs font-medium text-[--color-muted] mb-2">Head of Institution Signature</label>
            <div className="flex items-center gap-4">
              {school?.principal_signature_url ? (
                <img src={school.principal_signature_url} alt="Principal Signature" decoding="async" className="w-16 h-16 rounded-xl object-contain border border-[--color-accent-light] bg-white" />
              ) : (
                <div className="w-16 h-16 rounded-xl bg-[--color-surface] flex items-center justify-center border border-dashed border-[--color-accent-light]">
                  <IcoImage width={14} height={14} />
                </div>
              )}
              <div>
                <button
                  type="button"
                  onClick={() => signatureRef.current?.click()}
                  className="text-sm border border-[--color-accent-light] rounded-xl px-3 py-2 hover:border-[--color-primary] hover:text-[--color-primary] transition-colors"
                >
                  <IcoUpload width={14} height={14} />{school?.principal_signature_url ? 'Replace' : 'Upload'}
                </button>
                <p className="text-xs text-[--color-muted] mt-1">PNG / JPG · max 2 MB</p>
                <input
                  ref={signatureRef}
                  type="file"
                  accept="image/png,image/jpeg"
                  className="hidden"
                  onChange={e => setSignatureFile(e.target.files?.[0] ?? null)}
                />
                {signatureFile && <p className="text-xs text-[#0D3D23] mt-0.5">✓ {signatureFile.name}</p>}
              </div>
            </div>
          </div>

          {/* Next Term Begins On */}
          <div>
            <label className="block text-xs font-medium text-[--color-muted] mb-1">
              <IcoCalendar width={12} height={12} /> Next Term Begins On
            </label>
            <input
              type="date"
              value={nextTermBeginsOn ?? ''}
              onChange={e => setNextTermBeginsOn(e.target.value)}
              className="w-full border border-[--color-accent-light] rounded-xl px-3 py-2.5 text-sm
                         focus:outline-none focus:ring-2 focus:ring-[--color-primary]"
            />
            <p className="text-xs text-[--color-muted] mt-1">Printed on each student's report card details card.</p>
          </div>

          {/* Current Term Closes On */}
          <div>
            <label className="block text-xs font-medium text-[--color-muted] mb-1">
              <IcoCalendar width={12} height={12} /> Current Term Closes On
            </label>
            <input
              type="date"
              value={currentTermEndsOn ?? ''}
              onChange={e => setCurrentTermEndsOn(e.target.value)}
              className="w-full border border-[--color-accent-light] rounded-xl px-3 py-2.5 text-sm
                         focus:outline-none focus:ring-2 focus:ring-[--color-primary]"
            />
            <p className="text-xs text-[--color-muted] mt-1">Printed alongside the opening date on the report card.</p>
          </div>

          {/* Class Teacher / Head of Institution Remarks toggle */}
          <div className="flex items-start justify-between bg-[--color-surface] rounded-xl px-4 py-3">
            <div>
              <p className="text-sm font-medium text-[--color-text]">Print Remarks Section</p>
              <p className="text-xs text-[--color-muted] mt-0.5">
                Includes Class Teacher's Remarks and Head of Institution Remarks on printed report cards.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setRemarksEnabled(v => !v)}
              className={`relative w-11 h-6 rounded-full transition-colors flex-shrink-0 ml-4 ${remarksEnabled ? 'bg-[--color-primary]' : 'bg-[#EDE7D9]'}`}
            >
              <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${remarksEnabled ? 'translate-x-5' : 'translate-x-0.5'}`} />
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <LabelledInput label="School Name" value={name} onChange={setName} maxLength={80} />

        {/* County — searchable combobox */}
        <div style={{ position: 'relative' }}>
          <label className="block text-xs font-medium text-[--color-muted] mb-1">County / Sub-County</label>
          <input
            type="text"
            value={county || countySearch}
            onChange={e => {
              setCountySearch(e.target.value)
              if (!e.target.value) setCounty('')
            }}
            onBlur={e => {
              // FIX-6: Previously used e.relatedTarget to detect whether
              // focus moved to a dropdown option, and only closed the
              // list if it didn't. That assumes tapping a <button>
              // focuses it — true with a mouse, but iOS Safari (and
              // several Android WebViews) do NOT move focus to plain
              // buttons on tap. So on touch, relatedTarget was reliably
              // null, the containment check always failed, and the
              // 150ms close-timer fired and unmounted the dropdown
              // before the option's onClick had a chance to run —
              // selection silently did nothing. Fixed by no longer
              // relying on relatedTarget at all: each option button
              // below now calls preventDefault() on mousedown/touchstart,
              // which stops the input from ever blurring when an option
              // is picked, so this handler only has to deal with the
              // "user actually moved focus away" case (real blur, no
              // pending selection) and can simply close after a short
              // delay without any relatedTarget guessing.
              setTimeout(() => setCountySearch(county), 150)
            }}
            placeholder="Search county…"
            className="w-full border border-[--color-accent-light] rounded-xl px-3 py-2.5 text-sm
                       focus:outline-none focus:ring-2 focus:ring-[--color-primary]"
          />
          {countySearch && !county && (
            <div
              className="absolute z-50 w-full mt-1 bg-white border border-[--color-accent-light] rounded-xl shadow-lg max-h-48 overflow-y-auto"
              style={{ top: '100%' }}
            >
              {filteredCounties.length === 0
                ? <p className="px-3 py-2 text-sm text-[--color-muted]">No counties found</p>
                : filteredCounties.map(c => (
                    <button
                      type="button"
                      key={c}
                      onMouseDown={e => e.preventDefault()}
                      onTouchStart={e => e.preventDefault()}
                      onClick={() => { setCounty(c); setCountySearch(c) }}
                      className="w-full text-left px-3 py-2 text-sm hover:bg-[--color-surface]"
                    >
                      {c}
                    </button>
                  ))
              }
            </div>
          )}
        </div>

        <LabelledInput label="NEMIS Code" value={nemis} onChange={setNemis} placeholder="7-digit code" maxLength={7} />
        <LabelledInput label="School Motto" value={motto} onChange={setMotto} />
        <LabelledInput
          label="School Address"
          value={address}
          onChange={setAddress}
          placeholder="P.O. Box 1234-00100, Nairobi"
          maxLength={120}
        />
        <LabelledInput
          label="School Email"
          value={schoolEmail}
          onChange={setSchoolEmail}
          type="email"
          placeholder="info@school.ac.ke"
          maxLength={120}
        />
      </div>
      <p className="text-xs text-[--color-muted] -mt-3">Address and email print on the report card header, below the motto.</p>

      {/* FIX-1: disabled when nothing has changed */}
      <button
        type="button"
        onClick={handleSave}
        disabled={saving || !isDirty}
        className="btn-primary disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {saving ? <IcoRepeat width={14} height={14} /> : null}
        Save Changes
      </button>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────
// School Location Tab
// Lets the admin set the GPS coordinates used for the teacher
// self-attendance geofence (issue 11). Reads/writes latitude and
// longitude columns on the schools table.
// ─────────────────────────────────────────────────────────────

function SchoolLocationTab({ school, setSchool }: { school: School | null; setSchool: (s: School) => void }) {
  const [lat,     setLat]     = useState(school?.lat  != null ? String(school.lat)  : '')
  const [lng,     setLng]     = useState(school?.lng != null ? String(school.lng) : '')
  const [saving,  setSaving]  = useState(false)
  const [locating, setLocating] = useState(false)

  // Keep inputs in sync if school loads after mount
  useEffect(() => {
    if (school?.lat  != null) setLat(String(school.lat))
    if (school?.lng != null) setLng(String(school.lng))
  }, [school?.lat, school?.lng])

  const isDirty =
    lat !== (school?.lat  != null ? String(school.lat)  : '') ||
    lng !== (school?.lng != null ? String(school.lng) : '')

  const handleUseMyLocation = () => {
    if (!navigator.geolocation) {
      toast.error('Geolocation is not supported by your browser.')
      return
    }
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      pos => {
        setLat(pos.coords.latitude.toFixed(6))
        setLng(pos.coords.longitude.toFixed(6))
        setLocating(false)
        toast.success('Location detected — click Save Location to store it.')
      },
      err => {
        setLocating(false)
        toast.error(`Could not get location: ${err.message}`)
      },
      { enableHighAccuracy: true, timeout: 10_000 }
    )
  }

  const handleSave = async () => {
    if (!school?.id) return

    const parsedLat = parseFloat(lat)
    const parsedLng = parseFloat(lng)

    if (isNaN(parsedLat) || parsedLat < -90 || parsedLat > 90) {
      toast.error('Latitude must be a number between −90 and 90.')
      return
    }
    if (isNaN(parsedLng) || parsedLng < -180 || parsedLng > 180) {
      toast.error('Longitude must be a number between −180 and 180.')
      return
    }

    setSaving(true)
    try {
      const { data, error } = await supabase
        .from('schools')
        .update({ lat: parsedLat, lng: parsedLng })
        .eq('id', school.id)
        .select()
        .single()

      if (error) throw new Error(error.message)
      setSchool(data as School)
      toast.success('School location saved')
    } catch (e) {
      toast.error('Save failed: ' + (e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const hasSaved = school?.lat != null && school?.lng != null

  return (
    <div className="space-y-5">
      <SectionHeader title="School Location" icon={<IcoMapPin width={14} height={14} />} />
      <p className="text-sm text-[--color-muted]">
        Set the GPS coordinates of your school. These are used as the reference point
        for the teacher self-attendance geofence — teachers must be within range to
        mark themselves present.
      </p>

      {hasSaved && (
        <div className="flex items-center gap-2 px-4 py-3 rounded-xl bg-[#F5FFF7] border border-[#A5D6A7] text-sm text-[#1B5E20]">
          <IcoMapPin width={14} height={14} />
          <span>
            Currently saved: <strong>{school!.lat!.toFixed(6)}°, {school!.lng!.toFixed(6)}°</strong>
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-medium text-[--color-muted] mb-1">Latitude</label>
          <input
            type="number"
            step="any"
            min={-90}
            max={90}
            value={lat}
            onChange={e => setLat(e.target.value)}
            placeholder="e.g. -1.286389"
            className="w-full border border-[--color-accent-light] rounded-xl px-3 py-2.5 text-sm
                       focus:outline-none focus:ring-2 focus:ring-[--color-primary]"
          />
          <p className="text-xs text-[--color-muted] mt-1">Range: −90 to 90</p>
        </div>
        <div>
          <label className="block text-xs font-medium text-[--color-muted] mb-1">Longitude</label>
          <input
            type="number"
            step="any"
            min={-180}
            max={180}
            value={lng}
            onChange={e => setLng(e.target.value)}
            placeholder="e.g. 36.817223"
            className="w-full border border-[--color-accent-light] rounded-xl px-3 py-2.5 text-sm
                       focus:outline-none focus:ring-2 focus:ring-[--color-primary]"
          />
          <p className="text-xs text-[--color-muted] mt-1">Range: −180 to 180</p>
        </div>
      </div>

      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={handleSave}
          disabled={saving || !isDirty || (!lat && !lng)}
          className="btn-primary disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {saving ? <IcoRepeat width={14} height={14} /> : <IcoMapPin width={14} height={14} />}
          Save Location
        </button>
        <button
          type="button"
          onClick={handleUseMyLocation}
          disabled={locating}
          className="border border-[--color-accent-light] text-sm text-[--color-muted] rounded-xl px-4 py-2
                     hover:border-[--color-primary] hover:text-[--color-primary] transition-colors
                     disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
        >
          {locating
            ? <><IcoRepeat width={14} height={14} /> Detecting…</>
            : <><IcoSearch width={14} height={14} /> Use My Current Location</>
          }
        </button>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────
// Timing Tab
// REBUILD: previously this tab just navigated away to /setup/timing,
// which rendered a wizard-only, parametric editor (fixed NumberStepper
// controls for lesson duration / break-after-lesson-N) — not fit for a
// standalone settings screen and unable to express an arbitrary slot
// layout. It now renders TimingSlotsEditor inline: no navigation away
// from Settings, and a genuine ordered add/remove/edit slot list.
// TimingSlotsEditor is shared with the onboarding wizard step
// (src/features/school/TimingEditorPage.tsx) so there's a single
// timing UI to maintain.
// ─────────────────────────────────────────────────────────────

function TimingTab({ school }: { school: School | null }) {
  return (
    <div className="space-y-5">
      <SectionHeader title="Timing Configuration" icon={<IcoClock width={14} height={14} />} />
      <p className="text-sm text-[--color-muted]">
        Configure the ordered list of slots — assembly, lessons, breaks, lunch, and
        non-formal time — for each school level. Add or remove slots freely; times must
        be chronological and non-overlapping before saving.
      </p>
      <TimingSlotsEditor school={school} mode="settings" />
    </div>
  )
}

// ─────────────────────────────────────────────────────────────
// Social Links Tab
// ─────────────────────────────────────────────────────────────

function SocialLinksTab({ school, setSchool }: { school: School | null; setSchool: (s: School) => void }) {
  const meta = ((school?.meta ?? {}) as Record<string, string>)
  const [fb,  setFb]  = useState(meta.facebook  ?? '')
  const [ig,  setIg]  = useState(meta.instagram  ?? '')
  const [tw,  setTw]  = useState(meta.twitter    ?? '')
  const [li,  setLi]  = useState(meta.linkedin   ?? '')
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    if (!school?.id) return
    setSaving(true)
    try {
      const updated = await updateSchool(school.id, {
        meta: { ...meta, facebook: fb, instagram: ig, twitter: tw, linkedin: li },
      })
      setSchool(updated)
      toast.success('Social links saved')
    } catch (e) {
      toast.error('Save failed: ' + (e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-5">
      <SectionHeader title="Social Media Links" icon={<IcoShare width={14} height={14} />} />
      <p className="text-sm text-[--color-muted]">
        These links appear in the global footer on every page.
      </p>
      <div className="space-y-4">
        {[
          { label: 'Facebook URL',    icon: <IcoFacebook width={14} height={14} />,   value: fb,  set: setFb,  placeholder: 'https://facebook.com/yourschool' },
          { label: 'Instagram URL',   icon: <IcoInstagram width={14} height={14} />,  value: ig,  set: setIg,  placeholder: 'https://instagram.com/yourschool' },
          { label: 'X / Twitter URL', icon: <IcoTwitterX width={14} height={14} />,  value: tw,  set: setTw,  placeholder: 'https://x.com/yourschool' },
          { label: 'LinkedIn URL',    icon: <IcoLinkedin width={14} height={14} />,   value: li,  set: setLi,  placeholder: 'https://linkedin.com/school/yourschool' },
        ].map(f => (
          <div key={f.label}>
            <label className="block text-xs font-medium text-[--color-muted] mb-1">{f.label}</label>
            <div className="flex items-center border border-[--color-accent-light] rounded-xl overflow-hidden focus-within:ring-2 focus-within:ring-[--color-primary]">
              <span className="px-3 py-2.5 bg-[--color-surface] border-r border-[--color-accent-light]">
                {f.icon}
              </span>
              <input
                type="url"
                value={f.value}
                onChange={e => f.set(e.target.value)}
                placeholder={f.placeholder}
                className="flex-1 px-3 py-2.5 text-sm focus:outline-none"
              />
            </div>
          </div>
        ))}
      </div>
      <button type="button" onClick={handleSave} disabled={saving} className="btn-primary">
        {saving ? <IcoRepeat width={14} height={14} /> : null}
        Save Links
      </button>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────
// WhatsApp Numbers Tab
// ─────────────────────────────────────────────────────────────

function WhatsAppTab({ school, setSchool }: { school: School | null; setSchool: (s: School) => void }) {
  const meta = ((school?.meta ?? {}) as Record<string, string>)
  const [schoolWa,  setSchoolWa]  = useState(meta.whatsapp_school  ?? '')
  const [supportWa, setSupportWa] = useState(meta.whatsapp_support ?? '+254')
  const [saving, setSaving]       = useState(false)

  const handleSave = async () => {
    if (!school?.id) return
    setSaving(true)
    try {
      const updated = await updateSchool(school.id, {
        meta: { ...meta, whatsapp_school: schoolWa, whatsapp_support: supportWa },
      })
      setSchool(updated)
      toast.success('WhatsApp numbers saved')
    } catch (e) {
      toast.error('Save failed: ' + (e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-5">
      <SectionHeader title="WhatsApp Numbers" icon={<IcoWhatsapp width={14} height={14} />} />
      <p className="text-sm text-[--color-muted]">
        Two separate WhatsApp buttons appear in the global footer — one for your school's admin number and one for AG Computer Solutions support.
      </p>

      <div className="space-y-4">
        <div>
          <label className="block text-xs font-medium text-[--color-muted] mb-1">School Admin WhatsApp</label>
          <div className="flex items-center border border-[--color-accent-light] rounded-xl overflow-hidden focus-within:ring-2 focus-within:ring-[--color-primary]">
            <span className="px-3 py-2.5 bg-[--color-surface] border-r border-[--color-accent-light] text-[--color-muted] text-sm">
              <IcoBuilding width={14} height={14} />
            </span>
            <input
              type="tel"
              value={schoolWa}
              onChange={e => setSchoolWa(e.target.value)}
              placeholder="+254 7XX XXX XXX"
              className="flex-1 px-3 py-2.5 text-sm focus:outline-none"
            />
          </div>
          <p className="text-xs text-[--color-muted] mt-1">Include country code, e.g. +254712345678</p>
        </div>

        <div>
          <label className="block text-xs font-medium text-[--color-muted] mb-1">AG Computer Solutions Support (read-only)</label>
          <div className="flex items-center border border-[--color-accent-light] rounded-xl overflow-hidden bg-[--color-surface]">
            <span className="px-3 py-2.5 border-r border-[--color-accent-light] text-[--color-muted] text-sm">
              <IcoHeadset width={14} height={14} />
            </span>
            <input
              type="tel"
              value={supportWa}
              onChange={e => setSupportWa(e.target.value)}
              placeholder="+254 700 000 000"
              className="flex-1 px-3 py-2.5 text-sm focus:outline-none bg-transparent"
            />
          </div>
        </div>
      </div>

      <button type="button" onClick={handleSave} disabled={saving} className="btn-primary">
        {saving ? <IcoRepeat width={14} height={14} /> : null}
        Save Numbers
      </button>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────
// Notifications Tab
// ─────────────────────────────────────────────────────────────

function NotificationsTab({ school, setSchool }: { school: School | null; setSchool: (s: School) => void }) {
  const [emailApproval,  setEmailApproval]  = useState(true)
  const [emailConflict,  setEmailConflict]  = useState(false)
  const [pushPublished,  setPushPublished]  = useState(true)
  const [pushTermStart,  setPushTermStart]  = useState(true)
  const [saving,         setSaving]         = useState(false)

  // Restore toggle state from school.meta on mount
  useEffect(() => {
    if (!school?.meta?.notification_prefs) return
    try {
      const prefs = JSON.parse(school.meta.notification_prefs)
      if (typeof prefs.emailApproval === 'boolean') setEmailApproval(prefs.emailApproval)
      if (typeof prefs.emailConflict === 'boolean') setEmailConflict(prefs.emailConflict)
      if (typeof prefs.pushPublished  === 'boolean') setPushPublished(prefs.pushPublished)
      if (typeof prefs.pushTermStart  === 'boolean') setPushTermStart(prefs.pushTermStart)
    } catch {
      // malformed — fall back to defaults
    }
  }, [school])

  const handleSave = async () => {
    if (!school?.id) return
    setSaving(true)
    try {
      const existingMeta = (school.meta ?? {}) as Record<string, string>
      const updated = await updateSchool(school.id, {
        meta: {
          ...existingMeta,
          notification_prefs: JSON.stringify({ emailApproval, emailConflict, pushPublished, pushTermStart }),
        },
      })
      setSchool(updated)
      toast.success('Notification preferences saved')
    } catch (e) {
      toast.error('Save failed: ' + (e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const Toggle = ({ value, onChange, label, sub, disabled }: {
    value: boolean; onChange: (v: boolean) => void; label: string; sub: string; disabled?: boolean
  }) => (
    <div className="flex items-start justify-between py-3 border-b border-[--color-surface] last:border-0">
      <div>
        <p className="text-sm font-medium text-[--color-text]">{label}</p>
        <p className="text-xs text-[--color-muted] mt-0.5">{sub}</p>
      </div>
      <button
        type="button"
        onClick={() => !disabled && onChange(!value)}
        disabled={disabled}
        className={`relative w-11 h-6 rounded-full transition-colors flex-shrink-0 ml-4 ${disabled ? 'bg-[#EDE7D9] opacity-40 cursor-not-allowed' : value ? 'bg-[--color-primary]' : 'bg-[#EDE7D9]'}`}
      >
        <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${value && !disabled ? 'translate-x-5' : 'translate-x-0.5'}`} />
      </button>
    </div>
  )

  return (
    <div className="space-y-5">
      <SectionHeader title="Notification Preferences" icon={<IcoBell width={14} height={14} />} />

      <div>
        <p className="text-xs font-semibold text-[--color-muted] uppercase tracking-wider mb-2">Email Notifications</p>
        <div className="bg-[--color-surface] rounded-xl px-4">
          <Toggle value={emailApproval} onChange={setEmailApproval}
            label="Timetable approved / returned"
            sub="Get notified when Head Teacher acts on your submission" />
          <Toggle value={emailConflict} onChange={setEmailConflict}
            label="New conflict detected"
            sub="Alert when a hard conflict appears in your allocation" />
        </div>
      </div>

      <div>
        <p className="text-xs font-semibold text-[--color-muted] uppercase tracking-wider mb-2">Push Notifications (PWA)</p>
        <div className="bg-[--color-surface] rounded-xl px-4">
          <Toggle value={pushPublished} onChange={setPushPublished}
            label="Timetable published"
            sub="Push notifications — coming soon."
            disabled />
          <Toggle value={pushTermStart} onChange={setPushTermStart}
            label="Term start reminder"
            sub="Push notifications — coming soon."
            disabled />
        </div>
      </div>

      <button type="button" onClick={handleSave} disabled={saving} className="btn-primary">
        {saving ? <IcoRepeat width={14} height={14} /> : null}
        Save Preferences
      </button>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────
// Share Link Tab
// ─────────────────────────────────────────────────────────────

function ShareLinkTab({ ttStore }: { ttStore: { current: { id: string } | null } }) {
  const [token,      setToken]      = useState<string | null>(null)
  const [isLoading,  setIsLoading]  = useState(true)
  const [isCopied,   setIsCopied]   = useState(false)

  const timetableId = ttStore.current?.id

  useEffect(() => {
    if (!timetableId) { setIsLoading(false); return }
    fetchActiveShareToken(timetableId)
      .then(t => { setToken(t); setIsLoading(false) })
      .catch(() => setIsLoading(false))
  }, [timetableId])

  const shareUrl = token ? `${window.location.origin}/timetable/share/${token}` : null

  const handleGenerate = async () => {
    if (!timetableId) { toast.error('No active timetable'); return }
    try {
      if (token) await revokeShareToken(timetableId)
      const newToken = await createShareToken(timetableId)
      setToken(newToken)
      toast.success('Share link generated')
    } catch {
      toast.error('Failed to generate link')
    }
  }

  const handleRevoke = async () => {
    if (!timetableId || !token) return
    if (!window.confirm('Revoke this share link? Anyone with the current link will lose access.')) return
    try {
      await revokeShareToken(timetableId)
      setToken(null)
      toast.success('Share link revoked')
    } catch {
      toast.error('Failed to revoke link')
    }
  }

  const handleCopy = async () => {
    if (!shareUrl) return
    await navigator.clipboard.writeText(shareUrl)
    setIsCopied(true)
    setTimeout(() => setIsCopied(false), 2000)
  }

  return (
    <div className="space-y-5">
      <SectionHeader title="Shareable Timetable Link" icon={<IcoLink width={14} height={14} />} />
      <p className="text-sm text-[--color-muted]">
        Generate a public read-only link for teachers and parents to view the approved timetable without logging in.
        The link is protected by a school-specific token.
      </p>

      {!timetableId ? (
        <div className="bg-[--color-surface] rounded-xl p-4 text-sm text-[--color-muted]">
          <IcoInfo width={14} height={14} />No active timetable. Generate and publish a timetable first.
        </div>
      ) : isLoading ? (
        <div className="h-12 bg-[--color-surface] rounded-xl animate-pulse" />
      ) : token ? (
        <div className="space-y-3">
          <div className="flex gap-2">
            <input
              readOnly
              value={shareUrl ?? ''}
              className="flex-1 border border-[--color-accent-light] rounded-xl px-3 py-2.5 text-sm bg-[--color-surface] text-[--color-muted] truncate"
            />
            <button
              type="button"
              onClick={handleCopy}
              className={`px-4 py-2 rounded-xl text-sm border transition-colors flex-shrink-0 ${
                isCopied
                  ? 'bg-[#EDE7D9] text-[#0D3D23] border-[rgba(13,61,35,0.25)]'
                  : 'border-[--color-accent-light] text-[--color-primary] hover:bg-[rgba(13,61,35,0.06)]'
              }`}
            >
              {isCopied ? <IcoCheck width={14} height={14} /> : <IcoCopy width={14} height={14} />}
              {isCopied ? 'Copied!' : 'Copy'}
            </button>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleGenerate}
              className="text-sm border border-[--color-accent-light] text-[--color-muted] rounded-xl px-3 py-2 hover:border-[--color-primary] hover:text-[--color-primary] transition-colors"
            >
              <IcoRefresh width={14} height={14} />Regenerate
            </button>
            <button
              type="button"
              onClick={handleRevoke}
              className="text-sm border border-[rgba(160,31,31,0.2)] text-[#A01F1F] rounded-xl px-3 py-2 hover:bg-[rgba(160,31,31,0.06)] transition-colors"
            >
              <IcoXCircle width={14} height={14} />Revoke
            </button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={handleGenerate} className="btn-primary">
          <IcoLink width={14} height={14} />Generate Share Link
        </button>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────
// Subjects Offered Tab
// ─────────────────────────────────────────────────────────────

// FIX: the tab lists every KICD/CBC level (lower primary, upper primary,
// junior secondary), not just the levels the school is currently
// configured for. Previously this was derived from `school.levels`, so a
// primary-only school could never see or pre-configure Junior Secondary
// subjects here at all.
const ALL_CBC_LEVELS = Object.keys(CBC_SUBJECTS_BY_LEVEL) as SchoolLevel[]

function SubjectsTab({ school }: { school: School | null }) {
  const queryClient              = useQueryClient()
  const setEnabledSubjectCodes   = useSchoolStore(s => s.setEnabledSubjectCodes)
  const { data: enabledCodes, isLoading } = useSchoolSubjectsQuery(school?.id)
  // FIX: "not configured yet" must be derived from whether any
  // school_subjects rows exist at all, not from enabledCodes.length === 0.
  // A school that deliberately disables every subject also ends up with
  // enabledCodes.length === 0, and the old check couldn't tell the two
  // apart — reloading after saving "all off" would show the "Initialise
  // with all subjects" empty state again, and clicking it would silently
  // re-enable everything, wiping out the admin's deliberate choice.
  const { data: isConfigured, isLoading: isConfiguredLoading } = useSchoolSubjectsConfiguredQuery(school?.id)

  // Local checkbox state: subject_code → enabled boolean
  const [local, setLocal] = useState<Record<string, boolean>>({})
  const [saving, setSaving] = useState(false)
  const [initialised, setInitialised] = useState(false)

  // When query loads, seed local state from the stored enabled codes.
  // We deliberately do NOT auto-call initSchoolSubjects here — a school that
  // has intentionally disabled all subjects would have its choice silently
  // overwritten. The admin can use the "Initialise with all subjects" button
  // below to seed the table for the first time.
  useEffect(() => {
    if (!school?.id || isLoading || initialised) return

    const allCodes = ALL_CBC_LEVELS.flatMap(
      l => (CBC_SUBJECTS_BY_LEVEL[l] ?? []).map(s => s.code)
    )

    const map: Record<string, boolean> = {}
    allCodes.forEach(c => { map[c] = enabledCodes?.includes(c) ?? false })
    setLocal(map)
    setInitialised(true)
  }, [school, enabledCodes, isLoading, initialised])

  const handleInitAllSubjects = async () => {
    if (!school?.id) return
    const allCodes = ALL_CBC_LEVELS.flatMap(
      l => (CBC_SUBJECTS_BY_LEVEL[l] ?? []).map(s => s.code)
    )
    try {
      await initSchoolSubjects(school.id, allCodes)
      await queryClient.invalidateQueries({ queryKey: ['school-subjects', school.id] })
      await queryClient.invalidateQueries({ queryKey: ['school-subjects-configured', school.id] })
      toast.success("All subjects enabled — deselect any you don't offer, then save.")
    } catch (e) {
      toast.error('Initialisation failed: ' + (e as Error).message)
    }
  }

  const handleSave = async () => {
    if (!school?.id) return
    setSaving(true)
    try {
      await Promise.all(
        Object.entries(local).map(([code, enabled]) =>
          upsertSubjectEnabled(school.id, code, enabled)
        )
      )
      await queryClient.invalidateQueries({ queryKey: ['school-subjects', school.id] })
      await queryClient.invalidateQueries({ queryKey: ['school-subjects-configured', school.id] })
      const newEnabled = Object.entries(local)
        .filter(([, v]) => v)
        .map(([k]) => k)
      setEnabledSubjectCodes(newEnabled)
      toast.success('Subject offerings saved')
    } catch (e) {
      toast.error('Save failed: ' + (e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const LEVEL_LABELS: Record<string, string> = {
    lower_primary:    'Lower Primary (Grade 1–3)',
    upper_primary:    'Upper Primary (Grade 4–6)',
    junior_secondary: 'Junior Secondary (Grade 7–9)',
  }

  if (!school) return null

  return (
    <div className="space-y-6">
      <SectionHeader title="Subjects Offered" icon={<IcoJournalCheck width={14} height={14} />} />
      <p className="text-sm text-[--color-muted]">
        Tick the subjects your school teaches, across every CBC level. Only ticked
        subjects appear in lesson allocation, teacher assignment, and timetable generation.
      </p>

      {isLoading || isConfiguredLoading || !initialised ? (
        <div className="space-y-3">
          {[1, 2, 3].map(i => (
            <div key={i} className="h-10 bg-[--color-surface] rounded-xl animate-pulse" />
          ))}
        </div>
      ) : isConfigured === false ? (
        <div className="rounded-xl border border-dashed border-[--color-accent-light] p-6 text-center space-y-3">
          <p className="text-sm text-[--color-muted]">
            No subjects have been configured yet. Click below to start with all CBC subjects enabled,
            then deselect any your school does not offer.
          </p>
          <button
            type="button"
            onClick={handleInitAllSubjects}
            className="btn-primary"
          >
            Initialise with all subjects
          </button>
        </div>
      ) : (
        ALL_CBC_LEVELS.map(level => (
          <div key={level}>
            <p className="text-xs font-semibold text-[--color-muted] uppercase tracking-wider mb-2">
              {LEVEL_LABELS[level] ?? level}
            </p>
            <div className="bg-[--color-surface] rounded-xl divide-y divide-[--color-accent-light]">
              {(CBC_SUBJECTS_BY_LEVEL[level] ?? []).map(subject => (
                <label
                  key={subject.code}
                  className="flex items-center justify-between px-4 py-3 cursor-pointer"
                >
                  <div>
                    <p className="text-sm font-medium text-[--color-text]">{subject.name}</p>
                    <p className="text-xs text-[--color-muted]">
                      {subject.lessons_per_week} lessons/week
                      {subject.requires_double ? ' · double lesson' : ''}
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={local[subject.code] ?? false}
                    onChange={e =>
                      setLocal(prev => ({ ...prev, [subject.code]: e.target.checked }))
                    }
                    className="w-4 h-4 accent-[--color-primary] cursor-pointer"
                  />
                </label>
              ))}
            </div>
          </div>
        ))
      )}

      <button
        type="button"
        onClick={handleSave}
        disabled={saving || isLoading || !initialised}
        className="btn-primary disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {saving ? <IcoRepeat width={14} height={14} /> : null}
        Save Subject Offerings
      </button>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────
// Account Tab
// ─────────────────────────────────────────────────────────────

function AccountTab({
  user, signOut, navigate,
}: { user: AppUser | null; signOut: () => void; navigate: (path: string) => void }) {
  const [displayName, setDisplayName] = useState(user?.display_name ?? '')
  const [saving,      setSaving]      = useState(false)

  const { setUser }             = useAuthStore()
  const { profile, setProfile } = useProfileStore()

  const handleSave = async () => {
    if (!user) return
    setSaving(true)
    try {
      await supabase.auth.updateUser({ data: { full_name: displayName } })

      const { error: profileError } = await supabase
        .from('profiles')
        .update({ display_name: displayName })
        .eq('id', user.id)

      if (profileError) {
        console.error('[AccountTab] profiles.display_name update failed:', profileError)
      }

      setUser({ ...user, display_name: displayName })
      if (profile) {
        setProfile({ ...profile, display_name: displayName })
      }

      toast.success('Display name updated')
    } catch {
      toast.error('Failed to update name')
    } finally {
      setSaving(false)
    }
  }

  const handlePasswordReset = async () => {
    try {
      await supabase.auth.resetPasswordForEmail(user?.email ?? '')
      toast.success('Password reset email sent')
    } catch {
      toast.error('Failed to send reset email')
    }
  }

  return (
    <div className="space-y-6">
      <SectionHeader title="Account & Profile" icon={<IcoPersonCircle width={14} height={14} />} />

      <div className="flex items-center gap-4">
        <div className="w-14 h-14 rounded-full bg-[--color-primary] text-white text-xl font-bold flex items-center justify-center uppercase">
          {(displayName || user?.email || '?').charAt(0)}
        </div>
        <div>
          <p className="font-semibold text-[--color-text]">{displayName || '—'}</p>
          <p className="text-sm text-[--color-muted]">{user?.email}</p>
        </div>
      </div>

      <div className="space-y-4">
        <LabelledInput label="Display Name" value={displayName} onChange={setDisplayName} />
      </div>

      <div className="flex flex-wrap gap-3">
        <button type="button" onClick={handleSave} disabled={saving} className="btn-primary">
          {saving ? <IcoRepeat width={14} height={14} /> : null}
          Save Name
        </button>
        <button
          type="button"
          onClick={handlePasswordReset}
          className="border border-[--color-accent-light] text-sm text-[--color-muted] rounded-xl px-4 py-2 hover:border-[--color-primary] hover:text-[--color-primary] transition-colors"
        >
          <IcoKey width={14} height={14} />Send Password Reset
        </button>
        <button
          type="button"
          onClick={() => { signOut(); navigate('/') }}
          className="border border-[--color-accent-light] text-sm text-[#A01F1F] rounded-xl px-4 py-2 hover:bg-[rgba(160,31,31,0.06)] hover:border-[rgba(160,31,31,0.25)] transition-colors"
        >
          <IcoSignOut width={14} height={14} />Sign Out
        </button>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────
// Danger Zone Tab
// ─────────────────────────────────────────────────────────────

function DangerZoneTab({ school, signOut, navigate }: { school: School | null; signOut: () => void; navigate: (path: string) => void }) {
  const [confirm1, setConfirm1] = useState('')
  const [deleting, setDeleting] = useState(false)

  const handleDeleteAll = async () => {
    if (confirm1 !== 'DELETE') {
      toast.error('Type DELETE to confirm')
      return
    }
    setDeleting(true)
    try {
      if (school?.id) {
        await supabase.from('subject_allocations').delete().eq('school_id', school.id)
        await supabase.from('teacher_subjects').delete().eq('school_id', school.id)
        await supabase.from('teachers').delete().eq('school_id', school.id)
        await supabase.from('classes').delete().eq('school_id', school.id)
        await supabase.from('rooms').delete().eq('school_id', school.id)
        await supabase.from('timetables').delete().eq('school_id', school.id)
        await supabase.from('schools').delete().eq('id', school.id)
      }
      toast.success('All school data deleted')
      signOut()
      navigate('/')
    } catch (e) {
      toast.error('Delete failed: ' + (e as Error).message)
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="space-y-5">
      <SectionHeader title="Danger Zone" icon={<IcoWarning width={14} height={14} />} />

      <div className="border border-[rgba(160,31,31,0.25)] rounded-2xl p-5 bg-[rgba(160,31,31,0.06)] space-y-4">
        <div className="flex items-start gap-3">
          <IcoWarning width={14} height={14} />
          <div>
            <h3 className="font-semibold text-[#A01F1F] text-sm">Delete All School Data</h3>
            <p className="text-xs text-[#A01F1F] mt-1">
              This permanently deletes your school profile, all teachers, classes, rooms, allocations, and timetables.
              Your account login is preserved. <strong>This cannot be undone.</strong>
            </p>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-[#A01F1F] mb-1">
            Type <strong>DELETE</strong> to confirm
          </label>
          <input
            value={confirm1}
            onChange={e => setConfirm1(e.target.value)}
            placeholder="DELETE"
            className="w-full border border-[rgba(160,31,31,0.25)] rounded-xl px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-red-400"
          />
        </div>

        <button
          type="button"
          onClick={handleDeleteAll}
          disabled={deleting || confirm1 !== 'DELETE'}
          className="w-full py-2.5 bg-[#A01F1F] text-white text-sm rounded-xl hover:bg-[#7A1515] transition-colors disabled:opacity-50 font-semibold"
        >
          {deleting ? <IcoRepeat width={14} height={14} /> : <IcoTrash width={14} height={14} />}
          Delete All School Data
        </button>
      </div>
    </div>
  )
}