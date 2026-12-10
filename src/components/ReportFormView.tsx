import {
  AlertCircle,
  CheckCircle2,
  Eye,
  Lock,
  Sparkles,
  Upload,
} from 'lucide-react';
import { ChangeEvent, FormEvent, useEffect, useRef, useState } from 'react';
import { api, CreateReportResponse } from '../api/client';
import { CandidateMatch, ReportType, VisionAnalysis } from '../shared/types';
import { ItemImage } from './ItemImage';

const ITEM_CATEGORIES = [
  'Electronics',
  'Bags & Luggage',
  'Keys & Access Cards',
  'Drinkware & Gear',
  'Wallets & IDs',
  'Accessories & Jewelry',
  'Books & Documents',
  'Clothing',
  'Other',
];

const CAMPUS_ZONES = [
  'North Campus',
  'Central Quad',
  'South Academic',
  'West Athletics',
  'East Transit Hub',
  'Off-Campus / Public Space',
];

const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const MAX_BYTES = 5 * 1024 * 1024;

interface ReportFormViewProps {
  mode: ReportType;
  onSuccess: (result: CreateReportResponse) => void;
  onViewMatches: () => void;
}

export function ReportFormView({ mode, onSuccess, onViewMatches }: ReportFormViewProps) {
  const isLost = mode === 'lost';
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [itemName, setItemName] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Electronics');
  const [location, setLocation] = useState('');
  const [locationZone, setLocationZone] = useState('Central Quad');
  const [eventDate, setEventDate] = useState(() => new Date().toISOString().slice(0, 10));

  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [privateNotes, setPrivateNotes] = useState('');

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [uploadedImageRef, setUploadedImageRef] = useState<string | null>(null);
  const [uploadedSignedUrl, setUploadedSignedUrl] = useState<string | null>(null);

  const [analyzing, setAnalyzing] = useState(false);
  const [visionError, setVisionError] = useState<string | null>(null);
  const [visionAnalysis, setVisionAnalysis] = useState<VisionAnalysis | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submittedResult, setSubmittedResult] = useState<CreateReportResponse | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  async function handleFileSelect(e: ChangeEvent<HTMLInputElement>) {
    setVisionError(null);
    const file = e.target.files?.[0];
    if (!file) return;

    if (!ALLOWED_TYPES.includes(file.type)) {
      setVisionError('Unsupported image format. Please choose a JPEG, PNG, WebP, or GIF image.');
      e.target.value = '';
      return;
    }
    if (file.size > MAX_BYTES) {
      setVisionError('Selected image exceeds the 5 MB maximum limit.');
      e.target.value = '';
      return;
    }

    setSelectedFile(file);
    setVisionAnalysis(null);
    setUploadedImageRef(null);
    setUploadedSignedUrl(null);
    const objectUrl = URL.createObjectURL(file);
    setPreviewUrl(objectUrl);

    // Upload image first so the report can preserve it even if Vision API is temporarily unavailable
    try {
      setAnalyzing(true);
      const uploaded = await api.uploadImage(file);
      const canonicalRef = uploaded.imageRef || uploaded.url;
      setUploadedImageRef(canonicalRef);
      setUploadedSignedUrl(uploaded.url);

      const visionRes = await api.analyzeExistingImage(uploaded.url);
      setVisionAnalysis(visionRes.analysis);

      // Gently pre-fill category or description only if user hasn't typed them yet
      if (visionRes.analysis.category) {
        setCategory(visionRes.analysis.category);
      }
      if (!description.trim() && visionRes.analysis.objectDescription) {
        setDescription(visionRes.analysis.objectDescription);
      }
    } catch (err) {
      setVisionError(
        err instanceof Error
          ? err.message
          : 'Vision Agent analysis failed. You can still submit your report manually.'
      );
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleRetryVision() {
    if (!uploadedSignedUrl && !uploadedImageRef && !selectedFile) return;
    setVisionError(null);
    setAnalyzing(true);
    try {
      if (uploadedSignedUrl || uploadedImageRef) {
        const res = await api.analyzeExistingImage(uploadedSignedUrl || uploadedImageRef!);
        setVisionAnalysis(res.analysis);
        setCategory(res.analysis.category);
      } else if (selectedFile) {
        const res = await api.analyzeImage(selectedFile);
        setVisionAnalysis(res.analysis);
        if (res.imageRef || res.imageUrl) {
          setUploadedImageRef(res.imageRef || res.imageUrl || null);
          setUploadedSignedUrl(res.imageUrl || null);
        }
        setCategory(res.analysis.category);
      }
    } catch (err) {
      setVisionError(err instanceof Error ? err.message : 'Vision analysis failed.');
    } finally {
      setAnalyzing(false);
    }
  }

  function applyVisionSummary() {
    if (!visionAnalysis) return;
    setCategory(visionAnalysis.category);
    const featureNote =
      visionAnalysis.distinctiveFeatures.length > 0
        ? ` Visible details: ${visionAnalysis.distinctiveFeatures.slice(0, 3).join('; ')}.`
        : '';
    setDescription(`${visionAnalysis.objectDescription}${featureNote}`);
    if (!itemName.trim()) {
      const brandPrefix = visionAnalysis.brand ? `${visionAnalysis.brand} ` : '';
      setItemName(`${visionAnalysis.primaryColor} ${brandPrefix}${visionAnalysis.category}`);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitError(null);

    if (itemName.trim().length < 3) {
      setSubmitError('Please enter an item name (at least 3 characters).');
      return;
    }
    if (description.trim().length < 10) {
      setSubmitError('Please provide a detailed description (at least 10 characters).');
      return;
    }
    if (location.trim().length < 3) {
      setSubmitError('Please specify the building or exact location.');
      return;
    }
    if (contactName.trim().length < 2 || !contactEmail.includes('@')) {
      setSubmitError('Please enter valid private contact details (name and email).');
      return;
    }

    setSubmitting(true);
    try {
      let finalImageUrl = uploadedImageRef;
      if (!finalImageUrl && selectedFile) {
        const uploaded = await api.uploadImage(selectedFile);
        finalImageUrl = uploaded.imageRef || uploaded.url;
        setUploadedImageRef(finalImageUrl);
        setUploadedSignedUrl(uploaded.url);
      }

      const result = await api.createReport({
        type: mode,
        itemName: itemName.trim(),
        description: description.trim(),
        category,
        location: location.trim(),
        locationZone,
        eventDate,
        imageUrl: finalImageUrl,
        visionAnalysis,
        privateContact: {
          name: contactName.trim(),
          email: contactEmail.trim(),
          phone: contactPhone.trim() || undefined,
        },
        privateVerificationNotes: privateNotes.trim() || undefined,
      });

      setSubmittedResult(result);
      onSuccess(result);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to submit report.');
    } finally {
      setSubmitting(false);
    }
  }

  function resetForm() {
    setItemName('');
    setDescription('');
    setLocation('');
    setContactName('');
    setContactEmail('');
    setContactPhone('');
    setPrivateNotes('');
    setSelectedFile(null);
    setPreviewUrl(null);
    setUploadedImageRef(null);
    setUploadedSignedUrl(null);
    setVisionAnalysis(null);
    setVisionError(null);
    setSubmitError(null);
    setSubmittedResult(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  if (submittedResult) {
    const matches: CandidateMatch[] = submittedResult.matches || [];
    return (
      <div className="max-w-3xl mx-auto rounded-xl bg-white border border-slate-200 p-6 sm:p-8 space-y-6">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              {isLost ? 'Lost Item Report Logged' : 'Found Item Report Logged'}
            </h1>
            <p className="text-sm text-slate-600 mt-1">
              Report <span className="font-mono text-slate-900">{submittedResult.report.id}</span>{' '}
              for <strong>{submittedResult.report.itemName}</strong> is active. Private contact
              details remain hidden from public listings.
            </p>
          </div>
        </div>

        {submittedResult.aiMatchStatus === 'error' ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <p className="font-semibold">Automated Matching Agent could not run right now</p>
            <p className="mt-1 text-xs text-amber-800">{submittedResult.aiMatchError}</p>
            <p className="mt-1 text-xs text-amber-800">
              Your report is safely saved and can be investigated manually from the Matches view.
            </p>
          </div>
        ) : matches.length > 0 ? (
          <div className="rounded-lg border border-lime-300 bg-lime-50/70 p-4 space-y-2">
            <p className="text-sm font-semibold text-slate-900">
              Matching Agent discovered {matches.length} candidate match
              {matches.length > 1 ? 'es' : ''}
            </p>
            <p className="text-xs text-slate-700">
              Top Similarity Index:{' '}
              <span className="font-mono font-semibold tabular-nums">
                {matches[0].similarityIndex} / 100
              </span>{' '}
              — {matches[0].agentSummary}
            </p>
          </div>
        ) : (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
            Matching Agent scanned all active opposite-type records and found no immediate
            high-similarity pairs. You will receive an alert in the Notification Center if a
            matching item is reported.
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 pt-2">
          <button
            type="button"
            onClick={onViewMatches}
            className="px-4 py-2 text-sm font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 transition-colors cursor-pointer"
          >
            Open Matching Explorer
          </button>
          <button
            type="button"
            onClick={resetForm}
            className="px-4 py-2 text-sm font-semibold rounded-lg border border-slate-300 text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer"
          >
            Submit Another Report
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
          {isLost ? 'Report a Lost Item' : 'Report a Found Item'}
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          {isLost
            ? 'Upload a reference photo if you have one and describe unique details. TRACE AI will scan found items for potential matches.'
            : 'Upload a photograph of the recovered item. Our Vision Agent extracts objective traits while keeping finder contact details private.'}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Form Column */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-7 rounded-xl bg-white border border-slate-200 p-6 space-y-5"
          noValidate
        >
          {submitError && (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-800 flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{submitError}</span>
            </div>
          )}

          {/* Photo Upload */}
          <div>
            <label htmlFor="item-photo-input" className="block text-sm font-medium text-slate-900">
              {isLost ? 'Reference Image Upload (Optional, max 5 MB)' : 'Item Photograph (Recommended, max 5 MB)'}
            </label>
            <p className="text-xs text-slate-500 mt-0.5">
              Supported formats: JPEG, PNG, WebP, GIF. Automatically analyzed by the Vision Agent.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <input
                ref={fileInputRef}
                id="item-photo-input"
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                onChange={handleFileSelect}
                className="sr-only"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer"
              >
                <Upload className="w-4 h-4 text-slate-600" aria-hidden="true" />
                {selectedFile ? 'Replace Image' : 'Choose Image'}
              </button>
              {selectedFile && (
                <span className="text-xs text-slate-600 font-mono truncate max-w-[260px]">
                  {selectedFile.name} ({Math.round(selectedFile.size / 1024)} KB)
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor="item-name" className="block text-sm font-medium text-slate-900">
                Item Name <span className="text-rose-600">*</span>
              </label>
              <input
                id="item-name"
                type="text"
                required
                value={itemName}
                onChange={(e) => setItemName(e.target.value)}
                placeholder={
                  isLost
                    ? 'e.g., Matte Black Sony Wireless Headphones'
                    : 'e.g., Silver Keyring with Black Key Fob'
                }
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-lime-400/50"
              />
            </div>

            <div>
              <label htmlFor="item-category" className="block text-sm font-medium text-slate-900">
                Category <span className="text-rose-600">*</span>
              </label>
              <select
                id="item-category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-lime-400/50"
              >
                {ITEM_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="event-date" className="block text-sm font-medium text-slate-900">
                {isLost ? 'Date Lost' : 'Date Found'} <span className="text-rose-600">*</span>
              </label>
              <input
                id="event-date"
                type="date"
                required
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 tabular-nums focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-lime-400/50"
              />
            </div>

            <div>
              <label htmlFor="location-zone" className="block text-sm font-medium text-slate-900">
                Campus / Area Zone <span className="text-rose-600">*</span>
              </label>
              <select
                id="location-zone"
                value={locationZone}
                onChange={(e) => setLocationZone(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-lime-400/50"
              >
                {CAMPUS_ZONES.map((zone) => (
                  <option key={zone} value={zone}>
                    {zone}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="exact-location" className="block text-sm font-medium text-slate-900">
                Specific Location <span className="text-rose-600">*</span>
              </label>
              <input
                id="exact-location"
                type="text"
                required
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g., Main Science Library, 2nd Floor"
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-lime-400/50"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="item-description" className="block text-sm font-medium text-slate-900">
                Public Description <span className="text-rose-600">*</span>
              </label>
              <textarea
                id="item-description"
                rows={3}
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe visible colors, scratches, stickers, case style, and context without exposing secret proof..."
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-lime-400/50"
              />
            </div>
          </div>

          {/* Private Contact & Clues */}
          <div className="pt-4 border-t border-slate-200 space-y-4">
            <div className="flex items-start gap-2">
              <Lock className="w-4 h-4 text-slate-700 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Private Contact &amp; Verification Clues
                </h2>
                <p className="text-xs text-slate-500">
                  Strictly hidden from public reports and only visible to authorized human review
                  coordinators.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="contact-name" className="block text-sm font-medium text-slate-900">
                  Your Name <span className="text-rose-600">*</span>
                </label>
                <input
                  id="contact-name"
                  type="text"
                  required
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="Full name or desk ID"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-lime-400/50"
                />
              </div>

              <div>
                <label htmlFor="contact-email" className="block text-sm font-medium text-slate-900">
                  Private Email <span className="text-rose-600">*</span>
                </label>
                <input
                  id="contact-email"
                  type="email"
                  required
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  placeholder="name@university.edu"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-lime-400/50"
                />
              </div>

              <div>
                <label htmlFor="contact-phone" className="block text-sm font-medium text-slate-900">
                  Phone (Optional)
                </label>
                <input
                  id="contact-phone"
                  type="tel"
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  placeholder="+1 (555) 000-0000"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-lime-400/50"
                />
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="private-notes" className="block text-sm font-medium text-slate-900">
                  Private Ownership / Intake Clues (Optional)
                </label>
                <textarea
                  id="private-notes"
                  rows={2}
                  value={privateNotes}
                  onChange={(e) => setPrivateNotes(e.target.value)}
                  placeholder={
                    isLost
                      ? 'Hidden serial number, engravings, inside pocket contents, or Bluetooth device name...'
                      : 'Hidden details visible only on physical inspection (e.g., locker #, engravings, inner contents) to verify future claimants...'
                  }
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-lime-400/50"
                />
              </div>
            </div>
          </div>

          <div className="pt-2 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={resetForm}
              className="px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Clear
            </button>
            <button
              type="submit"
              disabled={submitting || analyzing}
              className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-lime-400 text-slate-950 hover:bg-lime-300 transition-colors cursor-pointer disabled:opacity-60"
            >
              {submitting
                ? 'Submitting & Scanning Matches...'
                : isLost
                  ? 'Submit Lost Report'
                  : 'Submit Found Report'}
            </button>
          </div>
        </form>

        {/* Vision Agent Inspection Column */}
        <aside className="lg:col-span-5 rounded-xl bg-white border border-slate-200 p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Eye className="w-4 h-4 text-lime-600" aria-hidden="true" />
              <h2 className="text-base font-semibold text-slate-900">Gemini Vision Agent</h2>
            </div>
            {visionAnalysis && (
              <button
                type="button"
                onClick={applyVisionSummary}
                className="inline-flex items-center gap-1 text-xs font-semibold text-lime-700 hover:text-lime-800 cursor-pointer whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                Apply to Form
              </button>
            )}
          </div>

          <ItemImage
            src={previewUrl}
            alt={itemName || 'Uploaded item preview'}
            aspectClass="aspect-[4/3]"
            className="rounded-lg border border-slate-200"
          />

          {analyzing && (
            <div className="py-4 space-y-2" aria-live="polite">
              <p className="text-sm font-medium text-slate-900">
                Inspecting photograph with Vision Agent...
              </p>
              <p className="text-xs text-slate-500">
                Extracting category, colors, visible brand confidence, and distinctive markings.
              </p>
            </div>
          )}

          {visionError && (
            <div
              role="alert"
              className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 space-y-2"
            >
              <p className="text-xs font-semibold text-amber-900">Vision Agent Notice</p>
              <p className="text-xs text-amber-800">{visionError}</p>
              {(uploadedSignedUrl || uploadedImageRef || selectedFile) && (
                <button
                  type="button"
                  onClick={handleRetryVision}
                  disabled={analyzing}
                  className="text-xs font-semibold text-slate-900 underline hover:text-lime-700 cursor-pointer"
                >
                  Retry Vision Analysis
                </button>
              )}
            </div>
          )}

          {!analyzing && !visionError && !visionAnalysis && (
            <p className="text-xs text-slate-500 leading-relaxed">
              Upload a JPEG, PNG, WebP, or GIF image (up to 5 MB) to inspect structured visual
              attributes automatically. Brand names are only recorded when visibly legible.
            </p>
          )}

          {visionAnalysis && (
            <div className="space-y-3 pt-2 border-t border-slate-100 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <span className="text-slate-500 block">Detected Category</span>
                  <span className="font-semibold text-slate-900">{visionAnalysis.category}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Primary Color</span>
                  <span className="font-semibold text-slate-900">{visionAnalysis.primaryColor}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Visible Brand</span>
                  <span className="font-semibold text-slate-900">
                    {visionAnalysis.brand ?? 'Not visibly identifiable'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Brand Confidence</span>
                  <span className="font-mono text-slate-800">{visionAnalysis.brandConfidence}</span>
                </div>
              </div>

              <div>
                <span className="text-slate-500 block mb-1">Object Description</span>
                <p className="text-slate-800 leading-relaxed">{visionAnalysis.objectDescription}</p>
              </div>

              {visionAnalysis.distinctiveFeatures.length > 0 && (
                <div>
                  <span className="text-slate-500 block mb-1">Distinctive Features</span>
                  <ul className="list-disc pl-4 space-y-1 text-slate-700">
                    {visionAnalysis.distinctiveFeatures.map((feat, i) => (
                      <li key={i}>{feat}</li>
                    ))}
                  </ul>
                </div>
              )}

              {visionAnalysis.uncertainties.length > 0 && (
                <div>
                  <span className="text-slate-500 block mb-1">Visual Uncertainties</span>
                  <ul className="list-disc pl-4 space-y-1 text-amber-800">
                    {visionAnalysis.uncertainties.map((u, i) => (
                      <li key={i}>{u}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
