import askConfirm from '../../Shared/askConfirm';
import { ListMessage } from '../../Shared/AppToaster';
import { ensureCheckedIn } from '../../../utils/dutyCheck';
import React, { useState, useRef, useEffect } from 'react';
import { ChevronLeft, X, Loader2, FileText, Mic } from 'lucide-react';
import { Document, Page, pdfjs } from 'react-pdf';
import 'react-pdf/dist/Page/AnnotationLayer.css';
import 'react-pdf/dist/Page/TextLayer.css';

if (typeof window !== 'undefined' && pdfjs && pdfjs.GlobalWorkerOptions) {
  pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.mjs';
}
import { useBanks, resolveTypedBank, banksForCheck, bankFromText } from '../../../utils/banks';
import { authHeaders } from '../../Shared/authHeaders';
import ReportViewer, { fetchReport } from '../../Shared/ReportViewer';
import localforage from 'localforage';
import toast from 'react-hot-toast';
import { isWordFile, fileMime, uploadDocumentFile, formatMB, resolveDocUrl } from '../../../utils/docFiles';
import { API_BASE_URL } from '../../../config/api';
import { queueOfflineCase, queuedItemFor, dropQueued } from '../../../services/offlineSyncService';
import TellCustomer from '../TellCustomer';
import { reconcileDocuments } from '../../../utils/reconciliation';
import { isStrictlyEmpty } from '../../../utils/canonicalSchema';

import Step1CaseSetup from './Step1CaseSetup';
import { readCoOwners, writeCoOwners, MAX_CO_OWNERS } from '../../../utils/coOwners';
import { reportFileName } from '../../../utils/reportFileName';
import Step2LegalDocs from './Step2LegalDocs';
import { landRateMissing } from './LandRateCard';
import Step3PropertyDetails from './Step3PropertyDetails';
import Step3CheckDetails, { missingDocDetails } from './Step3CheckDetails';
import { voiceToCase } from './voiceToCase';
import CaseStepper, { stepIndex, SHEET_STEPS, sheetStepIndex } from './CaseStepper';
import OfficeSheetStep, { EMPTY_SHEET, sheetToCase, sheetMissing } from './OfficeSheetStep';
import VoiceSheetFill, { sheetFilledList } from './VoiceSheetFill';
import AiReviewCall from './AiReviewCall';
import Step4SiteImages from './Step4SiteImages';
import ValocityFilesCard from '../../Shared/ValocityFilesCard';
import { WaitCard } from '../../Shared/ReadingProgress';
import { isValocityBank, portalOfBank } from '../../../utils/valocityFiles';
import Step5ExtractedDataReview from './Step5ExtractedDataReview';
import Step6FinalReviewSignature from './Step6FinalReviewSignature';
import { getPageDisplayInfo, formatFileSize, isBuiltProperty, REQUIRED_DOCS } from './caseModalHelpers';
import { oldestBuildingAge, tooOldText, MAX_BUILDING_AGE } from '../../../utils/buildingAge';
import { useProvideScreenActions } from '../../../utils/screenActions';
import { Camera as CameraIcon, UserRound } from 'lucide-react';
import { MAX_SITE_PHOTOS, MIN_SITE_PHOTOS, currentPosition, addressFor, drawStamp, fileHash, readExifGps, imageToCanvas } from '../../../utils/sitePhotos';

import {
  FALLBACK_PROPERTY_TYPES,
  FALLBACK_PLOT_TYPES,
  FALLBACK_ROAD_TYPES,
  FALLBACK_STRUCTURE_TYPES,
  FALLBACK_FLOORING_TYPES,
  DOC_VALIDATION_RULES,
  computeBufferHash,
  getPdfPageCount,
  extractPdfText,
  optimizeImageForOCR,
  extractAllMetadata,
  convertLocalMetaToCanonical,
  applyLocalMetaDirectly,
  validateDocOCR,
  handleExtractedDocMeta,
  applyExtractedMeta,
  mapSaleDeedToPropertyDetails,
  sanitizePropertyDetails,
  plotFromRoads,
  withOfficePlotTypes
} from '../caseValidationHelpers';

export default function CaseCreationModal({
  isOpen,
  onClose,
  currentUser,
  editingCaseId: propEditingCaseId,
  onCaseSaved,
  initialDocFiles = null, // { saleDeed: [File], … } picked in the New Case sheet: checked here one document at a time
  initialSheet = null,    // { files: [uploaded office-sheet pages], fields } picked and read in the New Case sheet
}) {

  // Modal State
  const [modalStep, setModalStep] = useState(1); 
  const [step3Phase, setStep3Phase] = useState('check'); // 'check' document details → 'site' site-visit details
  useEffect(() => { if (modalStep !== 3) setStep3Phase('check'); }, [modalStep]);
  const [clientName, setClientName] = useState('');
  const [clientFatherName, setClientFatherName] = useState('');
  // Client name and bank set by the admin on an assigned case: shown, not editable
  const [lockedFields, setLockedFields] = useState({ clientName: false, bankName: false, bankBranch: false });
  
  // Bank & District State (Dynamic)
  // One bank list for the whole app (Super Admin → Settings → Banks)
  const bankRecords = useBanks();
  const availableBanks = bankRecords.map(b => b.name);
  const [availableDistricts, setAvailableDistricts] = useState(() => {
    try {
      const saved = localStorage.getItem('valuation_custom_districts');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const [bankName, setBankName] = useState('');
  const [bankBranch, setBankBranch] = useState('');
  const [bankDistrict, setBankDistrict] = useState('');
  const [showBankDropdown, setShowBankDropdown] = useState(false);

  // Dynamic dropdown options loaded from DB config
  const [propertyTypes, setPropertyTypes] = useState(FALLBACK_PROPERTY_TYPES);
  const [plotTypes, setPlotTypes] = useState(FALLBACK_PLOT_TYPES);
  const [roadTypes, setRoadTypes] = useState(FALLBACK_ROAD_TYPES);
  const [structureTypes, setStructureTypes] = useState(FALLBACK_STRUCTURE_TYPES);
  const [flooringTypes, setFlooringTypes] = useState(FALLBACK_FLOORING_TYPES);
  const [_dynamicConfig, setDynamicConfig] = useState(null);
  
  const [extractedData, setExtractedData] = useState(null);
  const [isDocumentVerified, setIsDocumentVerified] = useState(false);
  const [rawOCRText, setRawOCRText] = useState('');

  const [siteImages, setSiteImages] = useState([]);
  const [locationData, setLocationData] = useState('Fetching location...');
  const [editingCaseId, setEditingCaseId] = useState(propEditingCaseId || null);
  // Each case keeps its own saved draft (per engineer), so one case's half-filled form
  // never appears inside another case.
  const draftKey = `caseDraft:${currentUser?.id || 'me'}:${editingCaseId || 'new'}`;
  // Don't auto-save until an assigned case has finished loading — otherwise an empty
  // form would be saved and later "restored" over the real case details.
  const [draftReady, setDraftReady] = useState(!propEditingCaseId);
  const [loadedAt, setLoadedAt] = useState(0); // each time the case finished loading from the server
  const usableDraft = (d) => d && d.modalStep > 0 && String(d.clientName || '').trim();
  // Which case a saved draft belongs to (file number), so an old draft never fills a different case
  const caseStampRef = useRef('');

  useEffect(() => {
    setEditingCaseId(propEditingCaseId || null);
  }, [propEditingCaseId]);

  useEffect(() => {
    if (modalStep === 4) {
      if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          (position) => {
            setLocationData(`Lat: ${position.coords.latitude.toFixed(6)}, Long: ${position.coords.longitude.toFixed(6)}`);
          },
          (error) => {
            console.warn('Geolocation failed or denied:', error);
            setLocationData('Location Unavailable (Check GPS Permissions)');
          }
        );
      } else {
        setLocationData('GPS Not Supported');
      }
    }
  }, [modalStep]);

  // ── Auto-restore in-progress draft on mount ───────────────────────────────
  // If the user refreshes mid-session, this picks up where they left off
  // without requiring them to click + and choose "Resume Draft" manually.
  useEffect(() => {
    const autoRestoreDraft = async () => {
      try {
        if (editingCaseId) return; // assigned cases restore their draft after loading from the server
        const draft = await localforage.getItem(draftKey);
        if (!usableDraft(draft)) return;

        // Restore all state directly
        setClientName(draft.clientName || '');
        setClientFatherName(draft.clientFatherName || '');
        setBankName(draft.bankName || '');
        setBankBranch(draft.bankBranch || '');
        setBankDistrict(draft.bankDistrict || '');
        setPropertyDetails(sanitizePropertyDetails({
          boundariesDoc: { north: '', south: '', east: '', west: '' },
          boundariesActual: { north: '', south: '', east: '', west: '' },
          buildingAge: '', flooringType: '', structureType: '', roadWidth: '',
          propertyType: '', roadType: '', plotType: '',
          deedNo: '', deedYear: '', netExtent: '', surveyNo: '', plotNo: '', khathaNo: '',
          assessmentNo: '', doorNo: '', approvalPlanNo: '', approvalPlanDate: '', builderName: '', managingPartner: '',
          flatNo: '', floorNo: '', additionsWork: [],
          siteValue: { plinthArea: '', floors: [{ id: 'gf', label: 'Ground Floor (GF)', value: '' }] },
          ...(draft.propertyDetails || {})
        }));
        setLocationData(draft.locationData || 'Fetching location...');
        setUploadedDocs(draft.uploadedDocs || { saleDeed: [], buildingPlan: [], propertyTax: [], marketValue: [], layoutPlan: [] });
        setSiteImages(draft.siteImages || []);
        setSiteSelfie(draft.siteSelfie || null);

        // Restore duplicate-check hashes
        const allHashes = new Set(
          Object.values(draft.uploadedDocs || {}).flat().map(p => p.id).filter(Boolean)
        );
        setUploadedFileHashes(allHashes);

        // Reopen the modal on the exact step the user was on
        setModalStep(draft.modalStep);
        toast('📋 Session restored — continuing where you left off.', { id: 'session-restored', duration: 3000, icon: '✅' });
      } catch (e) {
        console.warn('Auto-restore draft failed:', e);
      }
    };
    autoRestoreDraft();
  }, []); // runs once on mount only


  const handleNewCaseClick = async () => {
    if (!(await ensureCheckedIn(currentUser?.id))) return;

    try {
      const draft = await localforage.getItem(draftKey);
      if (draft) {
        setShowDraftPrompt(draft);
      } else {
        setModalStep(1);
      }
    } catch (e) {
      setModalStep(1);
    }
  };

  const handleResumeDraft = (draft) => {
    // Pages are stored as data URLs — use them directly, they survive refresh
    setClientName(draft.clientName || '');
    setClientFatherName(draft.clientFatherName || '');
    setBankName(draft.bankName || '');
    setBankBranch(draft.bankBranch || '');
    setBankDistrict(draft.bankDistrict || '');
    setPropertyDetails(sanitizePropertyDetails({
      boundariesDoc: { north: '', south: '', east: '', west: '' },
      boundariesActual: { north: '', south: '', east: '', west: '' },
      buildingAge: '', flooringType: '', structureType: '', roadWidth: '',
      propertyType: '', roadType: '', plotType: '',
      deedNo: '', deedYear: '', netExtent: '', surveyNo: '', plotNo: '', khathaNo: '',
      assessmentNo: '', doorNo: '', approvalPlanNo: '', approvalPlanDate: '', builderName: '', managingPartner: '',
      flatNo: '', floorNo: '', additionsWork: [],
      siteValue: { plinthArea: '', floors: [{ id: 'gf', label: 'Ground Floor (GF)', value: '' }] },
      vendors: [], aadharNumbers: [], stampPapers: [], witnesses: [], documentPreparedBy: '', correctionDetails: '',
      ...(draft.propertyDetails || {})
    }));
    setLocationData(draft.locationData || 'Fetching location...');
    setUploadedDocs(draft.uploadedDocs || { saleDeed: [], buildingPlan: [], propertyTax: [], marketValue: [], layoutPlan: [] });
    setSiteImages(draft.siteImages || []);
    setSiteSelfie(draft.siteSelfie || null);
    // Restore upload hashes so the duplicate check still works
    const allHashes = new Set(
      Object.values(draft.uploadedDocs || {}).flat().map(p => p.id).filter(Boolean)
    );
    setUploadedFileHashes(allHashes);
    setShowDraftPrompt(null);
    setModalStep(draft.modalStep || 1);
  };

  const handleDiscardDraft = async () => {
    await localforage.removeItem(draftKey);
    setShowDraftPrompt(null);
    
    // Reset state
    setClientName(''); setLockedFields({ clientName: false, bankName: false, bankBranch: false });
    setClientFatherName('');
    setBankName('');
    setBankBranch('');
    setBankDistrict('');
    setPropertyDetails({ boundariesDoc: { north: '', south: '', east: '', west: '' }, boundariesActual: { north: '', south: '', east: '', west: '' }, buildingAge: '', flooringType: '', structureType: '', roadWidth: '', propertyType: '', roadType: '', plotType: '', deedNo: '', deedYear: '', netExtent: '', surveyNo: '', plotNo: '', khathaNo: '', assessmentNo: '', doorNo: '', approvalPlanNo: '', approvalPlanDate: '', builderName: '', managingPartner: '', flatNo: '', floorNo: '', additionsWork: [], siteValue: { plinthArea: '', floors: [{ id: 'gf', label: 'Ground Floor (GF)', value: '' }] }, vendors: [], aadharNumbers: [], stampPapers: [], witnesses: [], documentPreparedBy: '', correctionDetails: '' });
    setUploadedDocs({ saleDeed: [], buildingPlan: [], propertyTax: [], marketValue: [], layoutPlan: [] });
    setSiteImages([]);
    setSiteSelfie(null);
    setEditingCaseId(null);
    setModalStep(1);
  };

  const handleResumeAssignedTask = async (c) => {
    if (!(await ensureCheckedIn(currentUser?.id))) return;

    try {
      // Fetch full details of the assigned case
      const res = await fetch(`${API_BASE_URL}/api/cases/${c.id}`);
      const fullCase = await res.json();
      
      setClientName(fullCase.clientName || fullCase.borrowerName || '');
      setLockedFields({ clientName: !fullCase.selfFiled && !!(fullCase.clientName || fullCase.borrowerName), bankName: !fullCase.selfFiled && !!fullCase.bankName, bankBranch: !fullCase.selfFiled && !!fullCase.bankBranch });
      setClientFatherName(fullCase.clientFatherName || '');
      setBankName(fullCase.bankName || '');
      setBankBranch(fullCase.bankBranch || '');
      setBankDistrict(fullCase.bankDistrict || '');
      setPropertyDetails(sanitizePropertyDetails({
        boundariesDoc: { north: '', south: '', east: '', west: '' },
        boundariesActual: { north: '', south: '', east: '', west: '' },
        buildingAge: '', flooringType: '', structureType: '', roadWidth: '',
        propertyType: '', roadType: '', plotType: '',
        deedNo: '', deedYear: '', netExtent: '', surveyNo: '', plotNo: '', khathaNo: '',
        assessmentNo: '', doorNo: '', approvalPlanNo: '', approvalPlanDate: '',
        builderName: '', managingPartner: '', flatNo: '', floorNo: '', additionsWork: [],
        siteValue: { plinthArea: '', floors: [{ id: 'gf', label: 'Ground Floor (GF)', value: '' }] },
        vendors: [], aadharNumbers: [], stampPapers: [], witnesses: [], documentPreparedBy: '', correctionDetails: '',
        ...(fullCase.propertyDetails || {})
      }));
      setLocationData(fullCase.locationData || 'Fetching location...');
      
      // Documents already saved on the case (incl. the office sheet) and the site selfie
      if (fullCase.documents && typeof fullCase.documents === 'object') {
        const docs = {};
        Object.entries(fullCase.documents).forEach(([k, pages]) => {
          if (Array.isArray(pages)) docs[k] = pages.map((pg, i) => ({ ...pg, id: pg.hash || pg.id || `${k}_${i}` }));
        });
        setUploadedDocs(prev => ({ ...prev, ...docs }));
      }
      setSiteSelfie(fullCase.siteSelfie ? { url: fullCase.siteSelfie } : null);
      // If there are already site photos or docs, load them
      if (fullCase.sitePhotos) {
        setSiteImages(fullCase.sitePhotos.map((url, idx) => ({ id: `site_${idx}`, url, name: `Site Image ${idx + 1}` })));
      }
      
      setEditingCaseId(c.id);
      setModalStep(1);
    } catch (err) {
      toast.error("Failed to load case details.");
    }
  };

  // Office sheet route (Super Admin switches it on per branch): sheet → photos + selfie → sign
  const [bypassAllowed, setBypassAllowed] = useState(false);
  const [demoOffice, setDemoOffice] = useState(false);
  const [siteSelfie, setSiteSelfie] = useState(null); // { url, lat, lng, takenAt }
  // Gouru AI review call before the case goes to the admin
  const aiReviewRef = useRef(null);
  const [reviewQuestions, setReviewQuestions] = useState(null);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [submitAfterReview, setSubmitAfterReview] = useState(false);
  useEffect(() => {
    if (!isOpen && modalStep === 0) return;
    fetch(`${API_BASE_URL}/api/branches`).then((r) => (r.ok ? r.json() : [])).then((list) => {
      const mine = Array.isArray(list) ? list.find((b) => b.id === currentUser?.branchId) : null; // only this engineer's branch
      setBypassAllowed(!!(mine && (mine.modes ? (mine.modes.sheet || mine.modes.audio) : mine.sheetBypass)));
      // App Review (Demo) office: the reviewers can't take site photos with GPS, so the visit proof is not asked
      setDemoOffice(!!(mine && (String(mine.code || '').toUpperCase() === 'DEMO' || /app\s*review/i.test(mine.name || ''))));
    }).catch(() => {});
  }, [isOpen, modalStep === 0]);
  const [propertyDetails, setPropertyDetails] = useState({
    boundariesDoc: { north: '', south: '', east: '', west: '' },
    boundariesActual: { north: '', south: '', east: '', west: '' },
    buildingAge: '',
    flooringType: '', structureType: '', roadWidth: '',
    propertyType: '', roadType: '', plotType: '',
    deedNo: '', deedYear: '', netExtent: '', surveyNo: '', plotNo: '', khathaNo: '',
    assessmentNo: '', doorNo: '', approvalPlanNo: '', approvalPlanDate: '',
    builderName: '', managingPartner: '', flatNo: '', floorNo: '', additionsWork: [],
    siteValue: { plinthArea: '', floors: [{ id: 'gf', label: 'Ground Floor (GF)', value: '' }] },
    vendors: [], aadharNumbers: [], stampPapers: [], witnesses: [], documentPreparedBy: '', correctionDetails: ''
  });

  // Document Upload State (Tracks arrays of uploaded page objects { id, url, name, isPdf })
  const [uploadedDocs, setUploadedDocs] = useState({
    saleDeed: [],
    buildingPlan: [],
    propertyTax: [],
    marketValue: [],
    layoutPlan: []
  });
  
  const [scanningDocs, setScanningDocs] = useState({});
  const [docErrors, setDocErrors] = useState({});
  const [scanProgress, setScanProgress] = useState({});
  const [extractedDocsMeta, setExtractedDocsMeta] = useState({});
  const [manuallyModifiedFields, setManuallyModifiedFields] = useState(() => new Set());
  const [reconciledPropertyMeta, setReconciledPropertyMeta] = useState(null);
  const [uploadedFileHashes, setUploadedFileHashes] = useState(new Set()); // content-hash dedup
  const [activeDocUpload, setActiveDocUpload] = useState(null);
  const activeDocUploadRef = useRef(null);
  
  // Preview Modal State
  const [previewImage, setPreviewImage] = useState(null);
  useEffect(() => { if (previewImage) window.dispatchEvent(new Event('gcr_reach_up')); }, [previewImage]);

  // Camera State
  const [isCameraActive, setIsCameraActive] = useState(false);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const fileInputRef = useRef(null);
  const siteImageFileInputRef = useRef(null);

  const renderFieldBadge = (fieldKey) => {
    if (!reconciledPropertyMeta) return null;
    const f = reconciledPropertyMeta[fieldKey];
    if (!f || !f.status || f.status === 'EMPTY') return null;
    const isVerified = f.status === 'VERIFIED';
    const isConflict = f.status === 'CONFLICT';
    const bgColor = isVerified ? '#dcfce7' : isConflict ? '#fef3c7' : '#e0f2fe';
    const textColor = isVerified ? '#166534' : isConflict ? '#92400e' : '#0369a1';
    const label = isVerified ? '✓ Verified' : isConflict ? '⚠ Conflict' : '⚡ Extracted';
    return (
      <span style={{ marginLeft: '8px', fontSize: '11px', padding: '2px 8px', borderRadius: '12px', backgroundColor: bgColor, color: textColor, fontWeight: '700' }}>
        {label}
      </span>
    );
  };

  const renderConflictOptions = (fieldKey) => {
    if (!reconciledPropertyMeta) return null;
    const f = reconciledPropertyMeta[fieldKey];
    if (!f || f.status !== 'CONFLICT' || !f.conflicts || f.conflicts.length === 0) return null;
    return (
      <div style={{ marginTop: '6px', fontSize: '12px', backgroundColor: '#fffbeb', border: '1px solid #fde68a', borderRadius: '6px', padding: '6px 10px', color: '#92400e' }}>
        <strong>Multiple values found:</strong>
        {f.conflicts.map((c, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => {
              setPropertyDetails(prev => ({ ...prev, [fieldKey]: c.value }));
              setManuallyModifiedFields(prev => new Set(prev).add(fieldKey));
            }}
            style={{ display: 'inline-block', margin: '4px 4px 0 0', padding: '2px 8px', backgroundColor: '#fef3c7', border: '1px solid #f59e0b', borderRadius: '4px', cursor: 'pointer', fontSize: '11px', color: '#78350f' }}
          >
            Use {c.value} ({c.source})
          </button>
        ))}
      </div>
    );
  };

  // Final Review & Signature State
  const sigCanvas = useRef({});
  const [signatureDataUrl, setSignatureDataUrl] = useState(null);
  // Final check: the engineer sees the finished bank-format report before submitting it
  const [reviewSignature, setReviewSignature] = useState(null);
  const openReportReview = (sig) => setReviewSignature(sig || '');
  // The engineer's saved digital signature (Settings → Digital Signature)
  const [savedSignature, setSavedSignature] = useState('');
  useEffect(() => {
    if (modalStep !== 7) return;
    fetch(`${API_BASE_URL}/api/auth/me`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : {}))
      .then(d => setSavedSignature(d?.user?.savedSignature || '')).catch(() => {});
  }, [modalStep]);
  // Figures from the bank's own report (APGB…) for the final-step summary
  const [bankValues, setBankValues] = useState(null);
  useEffect(() => {
    if (modalStep !== 7 || !editingCaseId || !bankName) { setBankValues(null); return; }  // 7 = Final Review
    let alive = true;
    fetch(`${API_BASE_URL}/api/cases/${editingCaseId}/report-preview?values=1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientName, clientFatherName, bankName, bankBranch, bankDistrict, propertyDetails }),
    }).then(r => (r.ok ? r.json() : {})).then(v => { if (alive) setBankValues(v && v.fairMarketValue ? v : null); }).catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modalStep, editingCaseId, bankName]);
  // District read from the deed fills the case's District when the admin left it empty
  useEffect(() => {
    const d = String(propertyDetails.district || '').trim();
    if (d && !String(bankDistrict || '').trim() && !lockedFields.bankDistrict) setBankDistrict(d);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [propertyDetails.district]);

  // Checks before submit (what a reviewing admin would send back)
  const [preChecks, setPreChecks] = useState(null);
  useEffect(() => {
    if (modalStep !== 7 || !editingCaseId) { setPreChecks(null); return; }
    let alive = true;
    fetch(`${API_BASE_URL}/api/cases/${editingCaseId}/pre-check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ propertyDetails, siteImages: siteImages.length }),
    }).then(r => (r.ok ? r.json() : null)).then(d => { if (alive) setPreChecks(d && Array.isArray(d.checks) ? d.checks : []); }).catch(() => { if (alive) setPreChecks([]); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modalStep, editingCaseId]);
  const [signatureUploadUrl, setSignatureUploadUrl] = useState(null);
  const [activeSignatureTab, setActiveSignatureTab] = useState('draw'); 
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [showSummaryDocs, setShowSummaryDocs] = useState(false);
  const [showSummaryImages, setShowSummaryImages] = useState(false);
  const [numPdfPages, setNumPdfPages] = useState(null);
  const [showDraftPrompt, setShowDraftPrompt] = useState(false);

  // Auto-Save Draft — data URLs are already permanent, just save directly
  useEffect(() => {
    if (draftReady && modalStep > 0 && modalStep < 7) {
      const draft = {
        clientName, clientFatherName, bankName, bankBranch, bankDistrict,
        propertyDetails, locationData, modalStep,
        uploadedDocs, // already contains data URLs — no conversion needed
        siteImages,
        siteSelfie,
        forCase: caseStampRef.current,
      };
      localforage.setItem(draftKey, draft).catch(err => console.error('Auto-save failed', err));
    }
  }, [draftReady, clientName, clientFatherName, bankName, bankBranch, bankDistrict, propertyDetails, locationData, uploadedDocs, siteImages, siteSelfie, modalStep]);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }
    setIsCameraActive(false);
  };

  useEffect(() => {
    return () => {
      stopCamera();
      // Cleanup object URLs to avoid memory leaks
      Object.values(uploadedDocs).flat().forEach(page => {
        if (page.url && page.url.startsWith('blob:')) URL.revokeObjectURL(page.url);
      });
    };
  }, []);

  // Fetch dynamic AppConfig from Backend API
  useEffect(() => {
    fetch(`${API_BASE_URL}/api/config`)
      .then(res => res.json())
      .then(cfg => {
        if (!cfg) return;
        setDynamicConfig(cfg);
        if (Array.isArray(cfg.propertyTypes) && cfg.propertyTypes.length > 0) setPropertyTypes(cfg.propertyTypes);
        if (Array.isArray(cfg.plotTypes) && cfg.plotTypes.length > 0) setPlotTypes(withOfficePlotTypes(cfg.plotTypes));
        if (Array.isArray(cfg.roadTypes) && cfg.roadTypes.length > 0) setRoadTypes(cfg.roadTypes);
        // The office sheet's own choices are always offered, whatever list is saved in settings
        const withSheet = (list, extra) => [...list, ...extra.filter((x) => !list.some((y) => y.toLowerCase() === x.toLowerCase()))];
        if (Array.isArray(cfg.structureTypes) && cfg.structureTypes.length > 0) setStructureTypes(withSheet(cfg.structureTypes, ['PEB structure']));
        if (Array.isArray(cfg.flooringTypes) && cfg.flooringTypes.length > 0) setFlooringTypes(withSheet(cfg.flooringTypes, ['Kadapa slab', 'Betham cherla']));
        if (Array.isArray(cfg.districts) && cfg.districts.length > 0) {
          setAvailableDistricts(prev => Array.from(new Set([...prev, ...cfg.districts])));
        }
      })
      .catch(err => console.warn("Could not load dynamic config:", err));
  }, []);

  const filteredBanks = availableBanks.filter(b => b.toLowerCase().includes(bankName.toLowerCase()));



  // Load existing case when editingCaseId is passed
  useEffect(() => {
    if (!editingCaseId) return;
    fetch(`${API_BASE_URL}/api/cases/${editingCaseId}`)
      .then(res => res.json())
      .then(fullCase => {
        setClientName(fullCase.clientName || fullCase.borrowerName || '');
        setLockedFields({ clientName: !fullCase.selfFiled && !!(fullCase.clientName || fullCase.borrowerName), bankName: !fullCase.selfFiled && !!fullCase.bankName, bankBranch: !fullCase.selfFiled && !!fullCase.bankBranch });
        setClientFatherName(fullCase.clientFatherName || '');
        setBankName(fullCase.bankName || '');
        setBankBranch(fullCase.bankBranch || '');
        setBankDistrict(fullCase.bankDistrict || '');
        setPropertyDetails({
          boundariesDoc: { north: '', south: '', east: '', west: '' },
          boundariesActual: { north: '', south: '', east: '', west: '' },
          buildingAge: '', flooringType: '', structureType: '', roadWidth: '',
          propertyType: '', roadType: '', plotType: '',
          deedNo: '', deedYear: '', netExtent: '', surveyNo: '', plotNo: '', khathaNo: '',
          assessmentNo: '', doorNo: '', approvalPlanNo: '', approvalPlanDate: '',
          builderName: '', managingPartner: '', flatNo: '', floorNo: '', additionsWork: [],
          siteValue: { plinthArea: '', floors: [{ id: 'gf', label: 'Ground Floor (GF)', value: '' }] },
          ...(fullCase.propertyDetails || {})
        });
        setLocationData(fullCase.locationData || 'Fetching location...');
        if (fullCase.sitePhotos) {
          setSiteImages(fullCase.sitePhotos.map((url, idx) => ({ id: `site_${idx}`, url, name: `Site Image ${idx + 1}` })));
        }
        // Work saved on this phone for this case (e.g. app closed mid-way) wins over the server copy
        caseStampRef.current = fullCase.fileNumber || String(fullCase.createdAt || '');
        return localforage.getItem(draftKey).then((draft) => {
          const sameCase = draft && (draft.forCase ? draft.forCase === caseStampRef.current
            : String(draft.clientName || '').trim().toLowerCase() === String(fullCase.clientName || '').trim().toLowerCase());
          if (draft && !sameCase) localforage.removeItem(draftKey).catch(() => {}); // left over from another case
          if (sameCase && usableDraft(draft)) {
            handleResumeDraft(draft);
            const progress = draft.modalStep > 1 || Object.values(draft.uploadedDocs || {}).some(a => (a || []).length) || (draft.siteImages || []).length;
            if (progress) toast('📋 Restored your unsaved work on this case.', { id: 'session-restored', duration: 3000, icon: '✅' });
          } else {
            setModalStep(1);
          }
        }).finally(() => { setDraftReady(true); setLoadedAt(Date.now()); });
      })
      .catch(err => {
        setDraftReady(true);
        console.error('Failed to load case details', err);
        toast.error('Failed to load case details.');
      });
  }, [editingCaseId]);

  // Picks a bank from the list (a typed short or old name is matched to the official one)
  const handleAddCustomBank = (name, list = bankRecords) => {
    const bank = resolveTypedBank(list, name).bank || null;
    if (bank) setBankName(bank.name);
    setShowBankDropdown(false);
    return bank;
  };

  const formatCurrency = (val) => {
    if (!val) return '';
    const num = val.toString().replace(/\D/g, '');
    if (!num) return '';
    return new Intl.NumberFormat('en-IN').format(num);
  };

  const formatFileSize = (bytes) => {
    if (!bytes || bytes <= 0) return '';
    const k = 1024;
    if (bytes < k) return `${bytes} B`;
    if (bytes < k * k) return `${(bytes / k).toFixed(1)} KB`;
    return `${(bytes / (k * k)).toFixed(2)} MB`;
  };

  const getPageDisplayInfo = (page, idx) => {
    if (!page) return { name: `Document_${idx + 1}`, ext: 'FILE', size: '', uploadedAt: '', isPdf: false };
    const rawName = page.name || `Document_Page_${idx + 1}`;
    let ext = page.extension;
    if (!ext) {
      if (rawName && rawName.includes('.')) {
        ext = rawName.split('.').pop();
      } else {
        ext = page.isPdf ? 'PDF' : 'JPG';
      }
    }
    ext = (ext || (page.isPdf ? 'PDF' : 'FILE')).toUpperCase().replace(/^\./, '');

    let size = page.sizeFormatted;
    if (!size && page.size) {
      size = formatFileSize(page.size);
    } else if (!size && page.url && page.url.startsWith('data:')) {
      const approx = Math.round((page.url.length * 3) / 4);
      size = formatFileSize(approx);
    }

    return {
      name: rawName,
      ext,
      size: size || '',
      uploadedAt: page.uploadedAt || '',
      isPdf: Boolean(page.isPdf || ext === 'PDF')
    };
  };

  // Office sheet route — only while the branch has it switched on
  const sheetMode = bypassAllowed && propertyDetails.entryMode === 'sheet';
  const sheet = propertyDetails.sheet || EMPTY_SHEET;
  const setSheet = (fn) => setPropertyDetails(prev => ({ ...prev, sheet: typeof fn === 'function' ? fn(prev.sheet || EMPTY_SHEET) : fn }));
  const sheetFiles = uploadedDocs.officeSheet || []; // every page / file of the office sheet
  const sheetFile = sheetFiles[0] || null;
  const setSheetFiles = (list) => setUploadedDocs(prev => ({ ...prev, officeSheet: Array.isArray(list) ? list : [] }));
  // 'docs' | 'sheet' | 'audio' — audio is the sheet route filled by voice (spoken or an uploaded recording); the paper sheet is optional
  const audioMode = sheetMode && propertyDetails.sheetSource === 'audio';
  const setEntryMode = (mode) => setPropertyDetails(prev => ({ ...prev, entryMode: mode === 'audio' ? 'sheet' : mode, sheetSource: mode === 'audio' ? 'audio' : mode === 'sheet' ? 'file' : prev.sheetSource }));

  // Audio route: what Gouru AI heard fills Step 1 (client, bank, branch, district, report type) and the whole office sheet
  // Short names, old names of merged banks, words in another order and small mishearings → the bank in the list
  const matchSpokenBank = (said) => bankFromText(bankRecords, said)?.name || '';
  // What voice heard for the bank and what it filled: if the engineer picks another bank, Gouru AI learns it
  const voiceBank = useRef(null); // { heard, filled }
  // Voice got the bank wrong (or missed it) and the engineer chose another: Gouru AI learns it for next time
  const learnBank = (picked) => {
    const vb = voiceBank.current;
    if (!vb || !vb.heard || !picked || picked === vb.filled) return;
    fetch(`${API_BASE_URL}/api/assist/voice-learn`, { method: 'POST', headers: authHeaders(), body: JSON.stringify({ items: [{ field: 'bank', heard: vb.heard, fixed: picked }] }) }).catch(() => {});
    voiceBank.current = null;
  };
  // Bank, branch and district said while on the office sheet step belong to the case, not only to the sheet
  const applySheetVoice = ({ bank, bankHeard, bankBranch: br, district } = {}) => {
    if (bank && !lockedFields.bankName) {
      const b = matchSpokenBank(bank);
      voiceBank.current = { heard: bankHeard || bank, filled: b };
      if (b) setBankName(b);
    }
    if (br && !lockedFields.bankBranch) setBankBranch(br);
    if (district) setBankDistrict(district);
  };
  // The bank read from the paper sheet (or heard before the bank list had loaded) fills an empty bank, once per value
  const sheetBankUsed = useRef('');
  useEffect(() => {
    const said = String(sheet.bank || '').trim();
    if (modalStep !== 8 || !said || !bankRecords.length || lockedFields.bankName || bankName.trim()) return;
    const mark = `${editingCaseId || 'new'}|${said}`;
    if (sheetBankUsed.current === mark) return;
    sheetBankUsed.current = mark;
    const b = matchSpokenBank(said);
    if (b) setBankName(b);
  }, [modalStep, sheet.bank, bankRecords, bankName, lockedFields.bankName, editingCaseId]); // eslint-disable-line react-hooks/exhaustive-deps
  // Every voice note (spoken or uploaded) is kept in the case's files: the admin can listen to it
  const addVoiceNote = (doc) => setUploadedDocs((prev) => ({ ...prev, voiceNotes: [...(prev.voiceNotes || []), doc] }));
  const [voiceMeta, setVoiceMeta] = useState(null); // { unsure, checks, values } of the last recording (marked on the sheet step)
  const applyAudio = (f, meta = {}) => {
    const filled = [];
    const skipped = [];
    setVoiceMeta((prev) => ({
      unsure: [...new Set([...(prev?.unsure || []), ...(meta.unsure || [])])],
      checks: [...(prev?.checks || []).filter((c) => !(meta.checks || []).some((x) => x.field === c.field)), ...(meta.checks || [])],
      values: { ...(prev?.values || {}), ...Object.fromEntries(sheetFilledList(f).map((x) => [x.key, x.value])) },
    }));
    // The office sheet (seen and checked on the Audio step)
    setSheet((prev) => {
      const out = { ...EMPTY_SHEET, ...(prev || {}) };
      for (const [k, v] of Object.entries(f)) {
        if (k === 'measurements' || k === 'boundaries') out[k] = { ...EMPTY_SHEET[k], ...(prev?.[k] || {}), ...v };
        else if (k in EMPTY_SHEET) out[k] = v;
      }
      return out;
    });
    // Step 1
    const purchase = (f.dealType || sheet.dealType) === 'Purchase';
    const name = purchase ? (f.applicantName || '') : (f.ownerName || '');
    const rel = purchase ? (f.applicantRelation || '') : (f.ownerRelation || '');
    if (name) {
      if (lockedFields.clientName) skipped.push('Client name (set by your admin)');
      else { setClientName(name); filled.push({ key: 'clientName', label: 'Client name', value: name }); }
    }
    if (rel) { setClientFatherName(rel); filled.push({ key: 'clientFatherName', label: "Father's / Husband's name", value: rel }); }
    if (f.bank) {
      const b = matchSpokenBank(f.bank);
      // Learn from the bank exactly as it was said (the server sends it as bankHeard), never from a matched name
      voiceBank.current = lockedFields.bankName ? null : { heard: f.bankHeard || f.bank, filled: b };
      if (lockedFields.bankName) skipped.push('Bank (set by your admin)');
      else if (b) { setBankName(b); filled.push({ key: 'bankName', label: 'Bank', value: b }); }
      else skipped.push(`Bank "${f.bank}" — not in the bank list, please pick it`);
    }
    if (f.bankBranch) {
      if (lockedFields.bankBranch) skipped.push('Branch (set by your admin)');
      else { setBankBranch(f.bankBranch); filled.push({ key: 'bankBranch', label: 'Branch', value: f.bankBranch }); }
    }
    if (f.district) { setBankDistrict(f.district); filled.push({ key: 'district', label: 'District', value: f.district }); }
    if (f.propertyType) {
      const pt = propertyTypes.find((x) => x.toLowerCase() === String(f.propertyType).toLowerCase());
      if (pt) { setPropertyDetails((prev) => ({ ...prev, propertyType: pt })); filled.push({ key: 'propertyType', label: 'Report type', value: pt }); }
    }
    // Joint owners → Step 1's "Owner 2, 3 …" (and the report)
    const co = (Array.isArray(f.coOwners) ? f.coOwners : []).filter((o) => o && String(o.name || '').trim());
    if (co.length) setPropertyDetails((prev) => ({ ...prev, report: writeCoOwners(prev.report, co) }));
    // Everything else the sheet got
    sheetFilledList(f).filter((x) => !['bank', 'propertyType'].includes(x.key)).forEach((x) => filled.push(x));
    return { filled, skipped };
  };

  // While a case is open, keep the page behind it still (scrolling the form must not move the case list)
  useEffect(() => {
    if (!(modalStep > 0)) return undefined;
    const root = document.documentElement;
    const prev = root.style.overflow;
    root.style.overflow = 'hidden';
    return () => { root.style.overflow = prev; };
  }, [modalStep > 0]);
  useEffect(() => {
    const incoming = (propertyDetails.sheet?.coOwners || []).filter((o) => o && String(o.name || '').trim());
    if (!incoming.length) return;
    setPropertyDetails((prev) => ({ ...prev, report: writeCoOwners(prev.report, incoming), sheet: { ...(prev.sheet || {}), coOwners: [] } }));
  }, [propertyDetails.sheet?.coOwners]); // eslint-disable-line react-hooks/exhaustive-deps
  const finishSheet = (s) => {
    learnBank(bankName);
    setPropertyDetails(prev => sheetToCase(s, prev));
    // The case is in the applicant's name (Purchase) or the owner's (Mortgage)
    const name = s.dealType === 'Purchase' ? s.applicantName : s.ownerName;
    if (name && !lockedFields.clientName) setClientName(name);
    const rel = s.dealType === 'Purchase' ? s.applicantRelation : s.ownerRelation;
    if (rel && !clientFatherName) setClientFatherName(rel);
    setModalStep(4);
  };

  // Office sheet picked in the New Case sheet: it is the case's office sheet (when the branch uses that route)
  // (applied again after every load: a second load would otherwise put the form back on Step 1)
  const sheetInitDone = useRef(0);
  useEffect(() => {
    if (!loadedAt || sheetInitDone.current === loadedAt || !editingCaseId || !initialSheet || !bypassAllowed) return;
    sheetInitDone.current = loadedAt;
    const files = Array.isArray(initialSheet.files) ? initialSheet.files : [];
    if (files.length) setUploadedDocs((prev) => ({ ...prev, officeSheet: files }));
    const f = initialSheet.fields || {};
    const s = { ...EMPTY_SHEET, ...f, measurements: { ...EMPTY_SHEET.measurements, ...(f.measurements || {}) }, boundaries: { ...EMPTY_SHEET.boundaries, ...(f.boundaries || {}) } };
    const fromAudio = initialSheet.source === 'audio';
    if (initialSheet.voice) setVoiceMeta(initialSheet.voice);
    if (Array.isArray(initialSheet.voiceNotes) && initialSheet.voiceNotes.length) setUploadedDocs((prev) => ({ ...prev, voiceNotes: [...(prev.voiceNotes || []).filter((x) => !initialSheet.voiceNotes.some((v) => v.id === x.id)), ...initialSheet.voiceNotes] }));
    const src = fromAudio ? 'audio' : 'file';
    const missing = files.length || fromAudio ? [...(bankName.trim() ? [] : ['Bank']), ...sheetMissing(s)] : ['the office sheet'];
    if (!missing.length) {
      // Everything the report needs was read: straight on to the site photos (the sheet stays one tap away)
      setPropertyDetails((prev) => sheetToCase(s, { ...prev, entryMode: 'sheet', sheetSource: src, sheet: s }));
      const name = s.dealType === 'Purchase' ? s.applicantName : s.ownerName;
      if (name && !lockedFields.clientName) setClientName(name);
      const rel = s.dealType === 'Purchase' ? s.applicantRelation : s.ownerRelation;
      if (rel) setClientFatherName((prev) => prev || rel);
      setSheetReadCount(Object.entries(s).filter(([k, v]) => k !== 'corrections' && (typeof v === 'object' ? Object.values(v || {}).some((x) => String(x || '').trim()) : String(v || '').trim())).length);
      setModalStep(4);
    } else {
      setPropertyDetails((prev) => ({ ...prev, entryMode: 'sheet', sheetSource: src, sheet: s }));
      setModalStep(8);
      if (files.length || fromAudio) toast(`Fill ${missing.length === 1 ? 'this' : `these ${missing.length}`} on the sheet, then go on to the photos: ${missing.join(', ')}`, { id: 'sheet-fill', duration: 7000 });
    }
  }, [loadedAt, editingCaseId, initialSheet, bypassAllowed]);
  const [sheetReadCount, setSheetReadCount] = useState(0); // >0: the case skipped the sheet step (read in New Case)

  // Documents picked in the New Case sheet: open the Documents step and run each through the usual
  // Gouru AI checks, one document at a time (so the duplicate check sees the ones before it)
  const docQueueRef = useRef(null);
  const docStepFor = useRef(0);
  useEffect(() => {
    if (!loadedAt || !editingCaseId || !initialDocFiles) return;
    if (docQueueRef.current === null) docQueueRef.current = Object.entries(initialDocFiles).filter(([, files]) => files && files.length);
    // Open the Documents step after each load while the picked files are still waiting
    if (docStepFor.current !== loadedAt && docQueueRef.current.length) { docStepFor.current = loadedAt; setModalStep(2); }
  }, [loadedAt, editingCaseId, initialDocFiles]);
  // All 5 documents added in New Case and accepted by Gouru AI → on to Check (Docs is done)
  const docsAdvanced = useRef(false);
  useEffect(() => {
    const q = docQueueRef.current;
    if (!q || q.length || docsAdvanced.current || modalStep !== 2 || Object.values(scanningDocs).some(Boolean)) return;
    docsAdvanced.current = true;
    const allIn = REQUIRED_DOCS.every((d) => (uploadedDocs[d.id] || []).length > 0);
    const noErrors = !Object.values(docErrors || {}).some(Boolean);
    if (allIn && noErrors) {
      setModalStep(3);
      toast.success('All 5 documents passed. Check what Gouru AI read.', { duration: 4000 });
    }
  }, [modalStep, scanningDocs, uploadedDocs, docErrors]);
  useEffect(() => {
    const q = docQueueRef.current;
    if (!q || !q.length || modalStep !== 2 || Object.values(scanningDocs).some(Boolean)) return;
    const [docId, files] = q.shift();
    activeDocUploadRef.current = docId;
    handleSimulateUpload({ target: { files } });
  }, [modalStep, scanningDocs, draftReady]); // eslint-disable-line react-hooks/exhaustive-deps

  // Spoken details → every field of the case (not only the page the engineer is on)
  const applyVoiceToCase = (f) => {
    const r = voiceToCase(f, { propertyDetails, lockedName: lockedFields.clientName, lists: { roadTypes, structureTypes, flooringTypes } });
    if (r.name) setClientName(r.name);
    if (r.fatherName) setClientFatherName(r.fatherName);
    if (r.paths.length) {
      setPropertyDetails((prev) => r.patch(prev));
      setManuallyModifiedFields((prev) => { const n = new Set(prev); r.paths.forEach((k) => n.add(k)); return n; });
    }
    return { filled: r.filled, skipped: r.skipped };
  };

  const handleNextToUpload = async () => {
    if (clientName.trim() === '' || bankName.trim() === '') {
      toast.error("Please enter both the client's name and the bank name.");
      return;
    }
    if (!propertyDetails.propertyType) {
      toast.error('Please choose the report type (House, Apartment, Open Site, Agriculture Land…).');
      return;
    }
    // The bank must be one from the list
    // A close match is suggested, not used silently: the engineer checks it and taps Next again
    // The list may not have loaded yet (weak signal, server waking up): load it now rather than call every bank wrong
    const banksNow = await banksForCheck(bankRecords);
    if (!banksNow.length) {
      toast.error('Could not load the bank list. Check the internet and tap Next again.');
      return;
    }
    const typed = resolveTypedBank(banksNow, bankName.trim());
    if (!typed.bank && typed.suggest && !lockedFields.bankName) {
      setBankName(typed.suggest.name);
      toast(`Did you mean “${typed.suggest.name}”? Check the bank and tap Next again.`, { duration: 6000 });
      return;
    }
    if (typed.note) toast(typed.note, { duration: 5000 });
    const pickedBank = handleAddCustomBank(bankName.trim(), banksNow);
    if (!pickedBank) {
      toast.error(`“${bankName.trim()}” is not in the bank list. Pick one from the list, or ask the Super Admin to add it.`);
      return;
    }
    learnBank(pickedBank.name);
    if (bankDistrict.trim()) {
      setAvailableDistricts(prev => {
        if (prev.includes(bankDistrict.trim())) return prev;
        const updated = [...prev, bankDistrict.trim()];
        try {
          localStorage.setItem('valuation_custom_districts', JSON.stringify(updated));
        } catch {}
        return updated;
      });
    }
    // The bank's own report format must exist for this property type (checked before the site visit)
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      try {
        const r = await fetch(`${API_BASE_URL}/api/cases/format-check`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bankName: bankName.trim(), propertyType: propertyDetails.propertyType }) });
        const fc = r.ok ? await r.json() : { ok: true };
        if (fc && fc.ok === false) { showValidationError(`⚠️ REPORT FORMAT NOT AVAILABLE\n${fc.message}\n\nPlease tell your admin.`); return; }
      } catch { /* no signal: checked again when the case is submitted */ }
    }
    setModalStep(sheetMode ? 8 : 2);
  };

  const showValidationError = (msg) => {
    toast((t) => (
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
        <div style={{ flex: 1, fontSize: '14px', color: '#0f172a' }}>
          {msg.split('\n').map((line, i) => (
            <div key={i} style={{
              marginBottom: line === '' ? '8px' : '4px',
              fontWeight: i === 0 ? '700' : '400',
              color: i === 0 ? '#dc2626' : 'inherit'
            }}>{line}</div>
          ))}
        </div>
        <button
          onClick={() => toast.dismiss(t.id)}
          style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '4px', color: '#64748b', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '4px' }}
          onMouseOver={e => e.currentTarget.style.backgroundColor = '#f1f5f9'}
          onMouseOut={e => e.currentTarget.style.backgroundColor = 'transparent'}
        ><X size={16} /></button>
      </div>
    ), { duration: 9000, style: { background: '#ffffff', color: '#0f172a', width: '92vw', maxWidth: '420px', borderLeft: '4px solid #ef4444', padding: '16px', boxShadow: '0 10px 30px rgba(0,0,0,.25)' } });
  };

  const handleSimulateUpload = async (e) => {
    if (!e.target.files || e.target.files.length === 0) return;

    const files = Array.from(e.target.files);
    const docId = activeDocUploadRef.current || activeDocUpload;
    if (!docId) {
      console.error("Upload error: active docId is missing");
      return;
    }

    const totalFiles = files.length;

    setScanningDocs(prev => ({ ...prev, [docId]: true }));
    setScanProgress(prev => ({
      ...prev,
      [docId]: {
        status: totalFiles > 1 ? `Preparing ${totalFiles} files...` : 'Preparing document...',
        detail: 'Reading file & verifying format',
        extractedPairs: [],
        total: totalFiles,
        completed: 0
      }
    }));
    setActiveDocUpload(null);
    activeDocUploadRef.current = null;

    const newPages = [];
    let errorMsg = null;
    let errorDetail = null; // shown on the document's own card
    const newHashes = [];
    setDocErrors(prev => ({ ...prev, [docId]: null })); // a new try clears the old message

    try {
      for (let fileIdx = 0; fileIdx < files.length; fileIdx++) {
        const file = files[fileIdx];
        const fileLabel = totalFiles > 1 ? ` (${fileIdx + 1}/${totalFiles})` : '';

        // ── Progress: format check ───────────────────────────────────────────
        setScanProgress(prev => ({
          ...prev,
          [docId]: {
            ...prev[docId],
            status: `Checking file format${fileLabel}...`,
            detail: `Verifying ${file.name}`,
            completed: fileIdx
          }
        }));

        // ── 0. FILE FORMAT: PDF, Word or photo — any size ───────────────────
        const fileExt = (file.name.split('.').pop() || '').toLowerCase();
        const isPdf = file.type === 'application/pdf' || fileExt === 'pdf';
        const isWord = isWordFile(file);
        const isImage = !isWord && (file.type.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'tif', 'tiff', 'heic'].includes(fileExt));

        if (!isPdf && !isImage && !isWord) {
          errorMsg = `⚠️ UNSUPPORTED FILE FORMAT: "${file.name}"\n\nPlease upload the document as a PDF, a Word file (.docx / .doc) or a photo (JPG, PNG).`;
          break;
        }

        // ── 1. CONTENT-HASH DUPLICATE CHECK ─────────────────────────────────
        setScanProgress(prev => ({
          ...prev,
          [docId]: {
            ...prev[docId],
            status: `Checking for duplicates${fileLabel}...`,
            detail: 'Computing content hash (detects renamed files)'
          }
        }));
        let fileHash;
        try {
          const buf = await file.arrayBuffer();
          fileHash = await computeBufferHash(buf);
        } catch {
          fileHash = `${file.name}-${file.size}-${file.lastModified}`;
        }

        if (uploadedFileHashes.has(fileHash)) {
          errorMsg = `🚫 DUPLICATE DETECTED: The file "${file.name}" is identical to a document already uploaded in this session.\n\nThe system uses content-hash verification — renaming a file does not bypass detection.`;
          break;
        }
        // Same file already used on another case?
        try {
          const dupRes = await fetch(`${API_BASE_URL}/api/cases/check-duplicates`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ hashes: [fileHash], caseId: editingCaseId || '' }),
          });
          const dup = dupRes.ok ? await dupRes.json() : null;
          if (dup && dup.duplicates && dup.duplicates.length) {
            errorMsg = `🚫 DUPLICATE DETECTED: "${file.name}" is already used on case ${dup.duplicates[0].fileNumber}.\n\nEvery case needs its own documents. Please upload this customer's own document.`;
            break;
          }
        } catch { /* offline: the server checks again when the case is saved */ }

        // ── 2. KEEP THE ORIGINAL ON THE SERVER (PDF / Word / anything over 1 MB) ────
        // The case then saves only a link, so a document of any size fits.
        let storedUrl = null;
        if (isPdf || isWord || file.size > 1024 * 1024) {
          setScanProgress(prev => ({
            ...prev,
            [docId]: { ...prev[docId], status: `Uploading ${formatMB(file.size)}${fileLabel}...`, detail: 'Saving the original document safely' }
          }));
          try {
            storedUrl = await uploadDocumentFile(file);
          } catch (upErr) {
            errorMsg = `⚠️ UPLOAD FAILED\n${upErr.message}`;
            break;
          }
        }

        // ── 3. READ THE FILE FOR CHECKING AND PREVIEW (Word files are read on the server) ────
        setScanProgress(prev => ({
          ...prev,
          [docId]: {
            ...prev[docId],
            status: `Reading file${fileLabel}...`,
            detail: 'Loading document into memory'
          }
        }));
        const readInline = !isWord && file.size <= 60 * 1024 * 1024; // very large files are checked from storage
        const dataUrl = readInline ? await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(file);
        }) : null;

        // ── 3. OCR / PDF TEXT VALIDATION WITH LIVE STREAMING ─────────────
        const scanMsg = isWord ? 'Gouru AI is reading the Word file...' : isPdf ? 'Gouru AI is scanning PDF (may take a few seconds)...' : 'Gouru AI is scanning document...';
        toast(scanMsg, { icon: '🔍', duration: 3000 });

        let clientText = '';
        let detectedPageCount = 1;
        let pdfExtracted = null;

        if (isPdf && readInline) {
          setScanProgress(prev => ({
            ...prev,
            [docId]: {
              ...prev[docId],
              status: `Analyzing PDF stream${fileLabel}...`,
              detail: 'Reading document pages & embedded text layers',
              currentPage: 1,
              totalPages: 1,
              liveSnippets: ['Scanning PDF stream...']
            }
          }));

          try {
            pdfExtracted = await extractPdfText(file, (pageNum, totalPages, pageLines) => {
              setScanProgress(prev => ({
                ...prev,
                [docId]: {
                  ...prev[docId],
                  status: `Gouru AI OCR Scanning Page ${pageNum} of ${totalPages}...`,
                  detail: `Extracting live text stream (Page ${pageNum}/${totalPages})`,
                  currentPage: pageNum,
                  totalPages: totalPages,
                  pageCount: totalPages,
                  liveSnippets: pageLines && pageLines.length > 0 ? pageLines.slice(0, 8) : [`Page ${pageNum}: Scanning layout & seal structure...`]
                }
              }));
            });

            if (pdfExtracted) {
              clientText = pdfExtracted.text || '';
              detectedPageCount = pdfExtracted.numPages || 1;
            }
          } catch (pdfErr) {
            console.warn('extractPdfText warning:', pdfErr);
          }
        }

        setScanProgress(prev => ({
          ...prev,
          [docId]: {
            ...prev[docId],
            status: `Gouru AI OCR Scanning in Progress${fileLabel}...`,
            detail: isPdf
              ? `Analyzing ${detectedPageCount} page${detectedPageCount > 1 ? 's' : ''}, municipal seals & sanction details`
              : 'Running OCR — reading stamps, signatures & seal details',
            currentPage: isPdf ? detectedPageCount : (fileIdx + 1),
            totalPages: isPdf ? detectedPageCount : totalFiles,
            pageCount: detectedPageCount,
            liveSnippets: (pdfExtracted?.snippets && pdfExtracted.snippets.length > 0)
              ? pdfExtracted.snippets.slice(0, 8)
              : (prev[docId]?.liveSnippets || ['Processing document text layers...'])
          }
        }));

        const validation = await validateDocOCR(dataUrl, docId, isPdf, readInline ? file : null, clientText, clientName, storedUrl);

        if (!validation.passed) {
          errorDetail = {
            title: validation.nameMismatch ? 'Name doesn’t match the customer' : 'Document not accepted',
            text: validation.reason || 'This document could not be accepted.',
            nameMismatch: Boolean(validation.nameMismatch),
            names: validation.namesOnDocument || [],
            fileName: file.name
          };
          errorMsg = validation.nameMismatch
            ? `⚠️ NAME MISMATCH — DOCUMENT REJECTED\n${validation.reason}`
            : `⚠️ DOCUMENT REJECTED\n${validation.reason}\n\nPlease upload the correct document.`;
          break;
        }

        if (validation.warning) {
          toast(validation.warning, { icon: '⚠️', duration: 5000 });
        } else {
          const rules = DOC_VALIDATION_RULES[docId];
          toast.success(`Gouru AI Verified ✓ — ${rules?.name || 'Document'} accepted.`);
        }

        // Show live extracted field badges and text snippets in the scanning box
        const extractedPairs = [];
        if (validation.extractedMeta) {
          const meta = validation.extractedMeta;
          const getv = (f) => (f && typeof f === 'object' && 'value' in f) ? f.value : f;
          const owner = getv(meta.ownerName || meta.purchaserName || meta.claimant || meta.clientName);
          if (owner) extractedPairs.push(`Owner: ${String(owner).slice(0, 22)}`);
          const father = getv(meta.fathersName || meta.fatherName);
          if (father) extractedPairs.push(`Father: ${String(father).slice(0, 22)}`);
          const vendor = getv(meta.vendorName || meta.executant);
          if (vendor) extractedPairs.push(`Vendor: ${String(vendor).slice(0, 22)}`);
          if (getv(meta.deedNo)) extractedPairs.push(`Deed No: ${getv(meta.deedNo)}`);
          if (getv(meta.deedYear)) extractedPairs.push(`Year: ${getv(meta.deedYear)}`);
          if (getv(meta.surveyNo)) extractedPairs.push(`Survey: ${getv(meta.surveyNo)}`);
          if (getv(meta.netExtent || meta.extent)) extractedPairs.push(`Extent: ${getv(meta.netExtent || meta.extent)}`);
          if (getv(meta.assessmentNo)) extractedPairs.push(`Assess: ${getv(meta.assessmentNo)}`);
          if (getv(meta.wardNo)) extractedPairs.push(`Ward: ${getv(meta.wardNo)}`);
          if (getv(meta.buildingAge)) extractedPairs.push(`Age: ${getv(meta.buildingAge)} yr(s)`);
          if (getv(meta.approvalPlanNo)) extractedPairs.push(`Permit: ${getv(meta.approvalPlanNo)}`);
          if (getv(meta.propertyType)) extractedPairs.push(`Type: ${getv(meta.propertyType)}`);
          if (getv(meta.structureType)) extractedPairs.push(`Structure: ${getv(meta.structureType)}`);
          if (getv(meta.marketValue)) {
            const rawMv = meta.marketValue;
            const mvStr = typeof rawMv === 'object' && rawMv ? String(rawMv.value || '') : String(rawMv || '');
            const mvNum = Number(mvStr.replace(/[^0-9.]/g, ''));
            if (!isNaN(mvNum) && mvNum > 0) extractedPairs.push(`MV: ₹${mvNum.toLocaleString('en-IN')}`);
          }
        }

        const finalPageCount = (validation.numPages && validation.numPages > 1)
          ? validation.numPages
          : (detectedPageCount > 1 ? detectedPageCount : (isPdf && readInline ? await getPdfPageCount(file) : 1));

        const liveSnippets = (validation.snippets && validation.snippets.length > 0)
          ? validation.snippets
          : ((pdfExtracted?.snippets && pdfExtracted.snippets.length > 0)
            ? pdfExtracted.snippets
            : (validation.ocrText ? validation.ocrText.split('\n').map(l => l.trim()).filter(l => l.length > 3).slice(0, 10) : []));

        setScanProgress(prev => ({
          ...prev,
          [docId]: {
            ...prev[docId],
            status: `Fields detected${fileLabel} ✓`,
            detail: `${extractedPairs.length} key fields extracted (${finalPageCount} page${finalPageCount > 1 ? 's' : ''})`,
            currentPage: isPdf ? finalPageCount : (fileIdx + 1),
            totalPages: isPdf ? finalPageCount : totalFiles,
            pageCount: finalPageCount,
            extractedPairs,
            liveSnippets
          }
        }));

        if (validation.extractedMeta) {
          // Apply extracted metadata to form
          applyExtractedMeta(
            validation.extractedMeta,
            propertyDetails,
            setPropertyDetails,
            toast,
            docId,
            setExtractedDocsMeta,
            setReconciledPropertyMeta,
            setClientName,
            clientName
          );
        }

        // Allow UI to showcase extracted field pills for 1.2 seconds before transitioning
        await new Promise(r => setTimeout(r, 1200));

        // ── Sale Deed: Deep auto-fill from local extractor ──────
        if (docId === 'saleDeed' && validation.saleDeedIntelligence?.extractedData) {
          const sdi = validation.saleDeedIntelligence.extractedData;
          mapSaleDeedToPropertyDetails(
            sdi,
            setPropertyDetails,
            setClientName,
            setClientFatherName,
            manuallyModifiedFields
          );
          if (Array.isArray(validation.saleDeedIntelligence.warnings)) {
            validation.saleDeedIntelligence.warnings.forEach(w => {
              if (w && typeof w === 'string' && !w.toLowerCase().includes('ollama')) {
                toast(w, { icon: 'ℹ️', duration: 5000 });
              }
            });
          }
        }

        const ext = (file.name.split('.').pop() || (isPdf ? 'pdf' : 'jpg')).toUpperCase();
        newPages.push({ 
          id: fileHash, 
          url: storedUrl || dataUrl, 
          name: file.name, 
          isPdf, 
          isWord,
          mime: fileMime(file),
          pageCount: finalPageCount,
          rawFile: null,
          size: file.size,
          sizeFormatted: formatFileSize(file.size),
          extension: ext,
          pendingVerification: Boolean(validation.pendingVerification),
          uploadedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        });
        newHashes.push(fileHash);

        // ── Per-file progress tick ────────────────────────────────────────────
        setScanProgress(prev => ({
          ...prev,
          [docId]: {
            ...prev[docId],
            completed: fileIdx + 1
          }
        }));
      }

      if (errorMsg) {
        // The full message sits on the document's card (with a fix button); the toast is one short line
        const lines = errorMsg.split('\n').map(l => l.trim()).filter(Boolean);
        const detail = errorDetail || {
          title: (lines[0] || 'Document not accepted').replace(/^[^A-Za-z]+/, '').replace(/:.*$/, '').toLowerCase().replace(/^./, c => c.toUpperCase()),
          text: lines.slice(1).join(' ') || lines[0] || '',
          nameMismatch: false,
          names: []
        };
        setDocErrors(prev => ({ ...prev, [docId]: detail }));
        const slotName = { saleDeed: 'Sale Deed', buildingPlan: 'Building plan', propertyTax: 'Property tax', marketValue: 'Market value certificate', layoutPlan: 'Layout plan' }[docId] || 'Document';
        toast.error(`${slotName}: ${detail.title.toLowerCase()} — see the message on the card.`, { duration: 4500 });
        newPages.forEach(p => p.url && p.url.startsWith('blob:') && URL.revokeObjectURL(p.url));
        return;
      }

      setUploadedFileHashes(prev => { const s = new Set(prev); newHashes.forEach(h => s.add(h)); return s; });
      setUploadedDocs(prev => ({ ...prev, [docId]: [...prev[docId], ...newPages] }));
    } catch (err) {
      console.error('File upload validation failed:', err);
      toast.error('An error occurred during file upload. Please try again.');
    } finally {
      setScanningDocs(prev => ({ ...prev, [docId]: false }));
      setScanProgress(prev => { const next = { ...prev }; delete next[docId]; return next; });
      if (e.target) e.target.value = null;
    }
  };


  const handleDeletePage = (docId, pageId, e) => {
    e.stopPropagation();
    setUploadedFileHashes(prev => { const s = new Set(prev); s.delete(pageId); return s; });
    setUploadedDocs(prev => ({ ...prev, [docId]: prev[docId].filter(p => p.id !== pageId) }));
  };

  const startCamera = async (docId) => {
    setActiveDocUpload(docId);
    setIsCameraActive(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ 
        video: { facingMode: docId === 'SITE_SELFIE' ? 'user' : 'environment' } 
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
    } catch (err) {
      console.error("Camera access denied or failed", err);
      toast.error("Unable to access camera. Please check browser permissions.");
      setIsCameraActive(false);
    }
  };

  const captureDocument = async () => {
    if (activeDocUpload && videoRef.current) {
      const docId = activeDocUpload;
      
      const canvas = document.createElement('canvas');
      canvas.width = videoRef.current.videoWidth || 480;
      canvas.height = videoRef.current.videoHeight || 640;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);

      if (docId === 'SITE_SELFIE') {
        // Selfie at the property: real GPS fix, stamped like the site photos
        let pos;
        try { pos = await currentPosition(); } catch (err) {
          stopCamera(); setActiveDocUpload(null);
          showValidationError(`⚠️ LOCATION REQUIRED\n${err.message}`);
          return;
        }
        stopCamera(); setActiveDocUpload(null);
        const address = await addressFor(pos.lat, pos.lng);
        drawStamp(canvas, { ...pos, address, caseLabel: [clientName, bankName].filter(Boolean).join(' · '),
                            engineer: currentUser?.name || currentUser?.username || '' });
        setSiteSelfie({ url: canvas.toDataURL('image/jpeg', 0.85), lat: pos.lat, lng: pos.lng, takenAt: pos.time.toISOString() });
        toast.success('Selfie saved with location and time.');
        return;
      }
      if (docId === 'SITE_IMAGES') {
        if (siteImages.length >= MAX_SITE_PHOTOS) {
          stopCamera(); setActiveDocUpload(null);
          showValidationError(`⚠️ PHOTO LIMIT REACHED\nA case can have at most ${MAX_SITE_PHOTOS} site photos. Remove one to add another.`);
          return;
        }
        // Real GPS fix at the moment of capture — no location, no photo
        let pos;
        try {
          pos = await currentPosition();
        } catch (err) {
          stopCamera(); setActiveDocUpload(null);
          showValidationError(`⚠️ LOCATION REQUIRED\n${err.message}`);
          return;
        }
        stopCamera();
        setActiveDocUpload(null);
        const address = await addressFor(pos.lat, pos.lng);
        drawStamp(canvas, { ...pos, address, caseLabel: [clientName, bankName].filter(Boolean).join(' · '),
                            engineer: currentUser?.name || currentUser?.username || '' });
        const frameUrl = canvas.toDataURL('image/jpeg', 0.9);
        const hash = await fileHash(await (await fetch(frameUrl)).arrayBuffer());
        setSiteImages(prev => [...prev, { id: `site_${Date.now()}`, hash, url: frameUrl, name: `Site Image ${prev.length + 1}`,
                                          lat: pos.lat, lng: pos.lng, takenAt: pos.time.toISOString(), source: 'camera' }]);
        setLocationData(`Lat: ${pos.lat.toFixed(6)}, Long: ${pos.lng.toFixed(6)}`);
        toast.success('Site photo saved with location and time.');
      } else {
        const frameUrl = canvas.toDataURL('image/jpeg');
        stopCamera();
        
        setScanningDocs(prev => ({ ...prev, [docId]: true }));
        setActiveDocUpload(null);

        // ── Validate camera-captured document via shared OCR validator ────
        try {
          toast('Gouru AI is scanning captured document...', { icon: '🔍', duration: 2500 });

          const validation = await validateDocOCR(frameUrl, docId, false, null, '', clientName);

          if (!validation.passed) {
            showValidationError(`⚠️ GOURU AI REJECTION:\n${validation.reason}`);
            setScanningDocs(prev => ({ ...prev, [docId]: false }));
            return;
          }

          if (validation.warning) {
            toast(validation.warning, { icon: '⚠️', duration: 5000 });
          } else {
            const rules = DOC_VALIDATION_RULES[docId];
            toast.success(`Gouru AI Verified ✓ — ${rules?.name || 'Document'} accepted.`);
          }

          // Auto-fill ALL extracted metadata into propertyDetails
          if (validation.extractedMeta) {
            applyExtractedMeta(
              validation.extractedMeta,
              propertyDetails,
              setPropertyDetails,
              toast,
              docId,
              setExtractedDocsMeta,
              setReconciledPropertyMeta,
              setClientName,
              clientName
            );
          }

          const captureHash = `camera_${Date.now()}_${Math.random().toString(36).slice(2)}`;
          const byteSize = Math.round((frameUrl.length * 3) / 4);
          const newPage = {
            id: captureHash,
            url: frameUrl,
            name: `Camera_Scan_Page_${uploadedDocs[docId].length + 1}.jpg`,
            isPdf: false,
            pageCount: 1,
            rawFile: null,
            size: byteSize,
            sizeFormatted: formatFileSize(byteSize),
            extension: 'JPG',
            uploadedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          };

          setUploadedFileHashes(prev => { const s = new Set(prev); s.add(captureHash); return s; });
          setUploadedDocs(prev => ({ ...prev, [docId]: [...prev[docId], newPage] }));
        } catch (err) {
          console.error('Camera OCR Scan Failed', err);
          showValidationError('⚠️ GOURU AI REJECTION:\nThe image quality is too poor or the document is unreadable. Please retake the photo with better lighting.');
        } finally {
          setScanningDocs(prev => ({ ...prev, [docId]: false }));
        }
      }
    }
  };

  const handleNextToPropertyDetails = () => {
    if (Object.values(scanningDocs || {}).some(Boolean)) {
      toast.error('Please wait — a document is still being checked.');
      return;
    }
    // Sanitize any garbage / object OCR values before showing Step 3
    setPropertyDetails(prev => sanitizePropertyDetails(prev));
    setModalStep(3);
  };

  const handleNextToSiteImages = () => {
    const p = propertyDetails;
    const built = isBuiltProperty(p.propertyType);
    const ba = p.boundariesActual || {};
    const missing = [];
    const noSides = ['north', 'south', 'east', 'west'].filter(s => !String(ba[s] || '').trim()).map(s => s[0].toUpperCase() + s.slice(1));
    if (noSides.length) missing.push(noSides.length === 4 ? 'Boundaries (all 4)' : `Boundary ${noSides.join(', ')}`);
    if (!p.propertyType) missing.push('Category type');
    if (!String(p.roadWidth || '').trim()) missing.push('Road width');
    if (!p.plotType && !plotFromRoads(p)) missing.push('Plot type');
    if (!p.roadType) missing.push('Road type');
    if (built) {
      if (String(p.buildingAge ?? '').trim() === '') missing.push('Age of building');
      if (!p.structureType) missing.push('Type of structure');
      if (!p.flooringType) missing.push('Type of flooring');
      if (!String(p.siteValue?.plinthArea || '').trim()) missing.push('Plinth area value');
      (p.siteValue?.floors || []).forEach(f => { if (!String(f.value || '').trim()) missing.push(`${f.label} area`); });
    }
    if (landRateMissing(p)) missing.push('Market land rate');
    // Over 30 years: not eligible for valuation
    if (built && oldestBuildingAge(p) > MAX_BUILDING_AGE) { toast.error(tooOldText(oldestBuildingAge(p)), { id: 'too-old', duration: 8000 }); return; }
    if (missing.length) {
      toast.error(<ListMessage title={`Fill ${missing.length === 1 ? 'this' : `these ${missing.length}`} to continue`} items={missing} hint={noSides.length ? "Boundaries: as seen at the site today." : undefined} />, { id: 'step-missing', duration: 7000 });
      return;
    }
    setModalStep(4);
  };

  const startAIExtraction = async () => {
    if (uploadedDocs.saleDeed.length === 0) {
      toast.error("MISSING CRITICAL DOCUMENT: The Registered Document / Sale Deed is strictly required for this Valuation Report. Please upload it.", { duration: 5000 });
      setModalStep(2); // Redirect to documents tab
      return;
    }
    
    if (siteImages.length === 0) {
      toast.error("Please capture at least one site image.");
      setModalStep(4);
      return;
    }

    // NEW SECURITY PROMPT (IDEA #1)
    const expectedDeedNo = window.prompt("🚨 SECURITY CHECK: Please enter the Document Registration Number exactly as it appears on the Sale Deed (e.g. 1234/2023).");
    if (!expectedDeedNo || expectedDeedNo.trim() === "") {
      toast.error("Extraction cancelled. Registration Number is required for security verification.", { duration: 4000 });
      return;
    }

    setModalStep(5);
    
    try {
      const firstPage = uploadedDocs.saleDeed[0];
      let base64Image = firstPage.url;
      
      // If we have a rawFile, read it as Data URL
      if (firstPage.rawFile) {
        const reader = new FileReader();
        base64Image = await new Promise((resolve, reject) => {
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(firstPage.rawFile);
        });
      }

      // Call Backend OCR API
      const res = await fetch(`${API_BASE_URL}/api/extract`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          image: base64Image,
          expectedDeedNo: expectedDeedNo 
        })
      });

      const result = await res.json();
      if (!res.ok) {
        toast.error(result.error || "Failed to extract data. Please upload a clearer image.", { duration: 8000 });
        setModalStep(2); 
        return;
      }

      const extracted = result.data.extracted;
      
      // Auto-fill some fields in propertyDetails
      setPropertyDetails(prev => ({
        ...prev,
        propertyType: prev.propertyType || 'Residential Building',
        surveyNo: extracted.surveyNo !== 'To be verified' ? extracted.surveyNo : prev.surveyNo,
        doorNo: extracted.doorNo !== 'To be verified' ? extracted.doorNo : prev.doorNo,
        netExtent: extracted.area !== 'To be verified' ? extracted.area : prev.netExtent
      }));

      if (extracted.ownerName !== "To be verified" && !lockedFields.clientName) {
        setClientName(extracted.ownerName);
      }

      setRawOCRText(result.data.rawText);
      setIsDocumentVerified(true);

      setExtractedData({
        documentType: 'SBI Format A - Valuation Report',
        ownerName: extracted.ownerName !== 'To be verified' ? extracted.ownerName : (clientName || 'Unknown Owner'),
        propertyType: propertyDetails.propertyType || 'Residential Building',
        surveyNo: extracted.surveyNo,
        doorNo: extracted.doorNo,
        wardNo: 'To be verified',
        colony: 'To be verified',
        city: 'To be verified',
        boundariesMatch: true,
        area: extracted.area,
        estimatedValue: 'Pending Estimation',
        confidence: `${Math.round(result.data.confidence)}%`,
        engine: 'Tesseract OCR Engine'
      });
      setModalStep(6);
    } catch (err) {
      console.error(err);
      toast.error("Failed to extract data. Please try again or upload a clearer image.", { duration: 8000 });
      setModalStep(2);
      setIsDocumentVerified(false);
    }
  };

  // All 5 documents must be on the case before it goes to the admin (they may be added in any order)
  const missingRequiredDocs = sheetMode
    ? (sheetFile || audioMode ? [] : [{ id: 'officeSheet', label: 'Office data sheet' }])
    : REQUIRED_DOCS.filter(d => !(uploadedDocs[d.id]?.length > 0));
  // A field corrected during the review call
  const applyReview = (field, value) => {
    if (field === 'clientName') { if (!lockedFields.clientName) setClientName(value); return; }
    if (field === 'clientFatherName') { setClientFatherName(value); return; }
    if (!field.startsWith('propertyDetails.')) return;
    const keys = field.split('.').slice(1);
    setPropertyDetails((prev) => {
      const next = JSON.parse(JSON.stringify(prev || {}));
      let o = next;
      keys.slice(0, -1).forEach((k) => { o[k] = o[k] && typeof o[k] === 'object' ? o[k] : {}; o = o[k]; });
      o[keys[keys.length - 1]] = value;
      return next;
    });
  };
  const finishReview = async ({ log, blob, mime, seconds }) => {
    let recordingDoc = null;
    if (blob && blob.size > 0) {
      try {
        const type = (mime || 'audio/webm').split(';')[0];
        const ext = /mp4|aac|m4a/.test(type) ? 'm4a' : /ogg/.test(type) ? 'ogg' : 'webm';
        const f = new File([blob], `Gouru AI review call.${ext}`, { type });
        const url = await uploadDocumentFile(f);
        recordingDoc = { name: f.name, url, isAudio: true, mime: type, size: blob.size, extension: ext.toUpperCase(), uploadedAt: new Date().toLocaleString('en-IN') };
      } catch { toast.error('The call recording could not be uploaded — your answers are saved.'); }
    }
    aiReviewRef.current = { status: 'verified', at: new Date().toISOString(), seconds, questions: (reviewQuestions || []).length, log, recording: recordingDoc?.url || '', recordingDoc };
    setReviewQuestions(null);
    setSubmitAfterReview(true);   // submit once the corrected fields are in place
  };

  const handleCreateCase = async () => {
    if (missingRequiredDocs.length) {
      showValidationError(`⚠️ DOCUMENTS MISSING\nPlease upload before submitting:\n${missingRequiredDocs.map(d => `• ${d.label.replace(/^\d+\.\s*/, '')}`).join('\n')}`);
      setModalStep(7);
      return;
    }
    // The server refuses a case without a bank: say so here and open the page where it is chosen
    if (!bankName.trim()) {
      showValidationError('⚠️ BANK NOT CHOSEN\nChoose the bank, then submit again. Everything you filled is kept.');
      setModalStep(sheetMode ? 8 : 1);
      return;
    }
    // FINAL FORM VALIDATION (STEP 3)
    if (rawOCRText) {
      const cleanRaw = rawOCRText.replace(/[\s\/-]/g, '').toLowerCase();
      
      if (propertyDetails.deedNo && propertyDetails.deedNo !== 'To be verified') {
        const cleanDeed = String(propertyDetails.deedNo).replace(/[\s\/-]/g, '').toLowerCase();
        if (!cleanRaw.includes(cleanDeed)) {
          toast.error(`🚨 SECURITY ALERT: The Deed Number [${propertyDetails.deedNo}] you entered does not match the uploaded Sale Deed. Please correct it.`, { duration: 6000 });
          setModalStep(3);
          return;
        }
      }
      
      if (propertyDetails.surveyNo && propertyDetails.surveyNo !== 'To be verified') {
        const cleanSurvey = String(propertyDetails.surveyNo).replace(/[\s\/-]/g, '').toLowerCase();
        if (!cleanRaw.includes(cleanSurvey)) {
          toast.error(`🚨 SECURITY ALERT: The Survey Number [${propertyDetails.surveyNo}] you entered does not match the uploaded Sale Deed. Please correct it.`, { duration: 6000 });
          setModalStep(3);
          return;
        }
      }
    }

    const payloadDocs = {};
    for (const key in uploadedDocs) {
      if (uploadedDocs[key].length > 0) {
        payloadDocs[key] = uploadedDocs[key].map(p => ({ 
          hash: p.id,
          pendingVerification: Boolean(p.pendingVerification),
          name: p.name, 
          isPdf: p.isPdf,
          url: p.url,
          size: p.size,
          sizeFormatted: p.sizeFormatted,
          extension: p.extension,
          uploadedAt: p.uploadedAt,
          // Voice notes: what Gouru AI heard, when, how long (shown to the admin with the recording)
          ...(key === 'voiceNotes' ? { isAudio: true, at: p.at, seconds: p.seconds, transcript: p.transcript, filled: p.filled, source: p.source } : {}),
        }));
      }
    }

    // Gouru AI review call: anything doubtful is asked to the engineer before the case goes to the admin
    const offlineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (!aiReviewRef.current && !offlineNow) {
      setReviewBusy(true);
      let qs = [];
      try {
        const r = await fetch(`${API_BASE_URL}/api/cases/ai-review`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ draft: { caseId: editingCaseId, clientName, clientFatherName, bankName, propertyDetails, documents: payloadDocs, siteImages: siteImages.length } }) });
        const j = r.ok ? await r.json() : { questions: [] };
        qs = Array.isArray(j.questions) ? j.questions : [];
      } catch { /* review unavailable: submit as usual */ }
      setReviewBusy(false);
      if (qs.length) { setReviewQuestions(qs); return; }
      aiReviewRef.current = { status: 'clear', at: new Date().toISOString(), questions: 0, log: [] };
    }
    if (aiReviewRef.current?.recordingDoc) payloadDocs.aiReviewCall = [aiReviewRef.current.recordingDoc];
    const aiReview = aiReviewRef.current
      ? (({ recordingDoc, ...rest }) => rest)(aiReviewRef.current)
      : { status: 'skipped', reason: offlineNow ? 'no signal' : 'not run', at: new Date().toISOString() };

    // The site's GPS (selfie, else the photos' average) goes into the report when its coordinates are not filled
    const gpsPts = [siteSelfie, ...siteImages].filter((p) => p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)) && p.lat !== null && p.lng !== null);
    const rep0 = propertyDetails.report || {};
    const withGps = gpsPts.length && !String(rep0.latitude || '').trim()
      ? { ...propertyDetails, report: { ...rep0, latitude: Number(gpsPts[0].lat).toFixed(6), longitude: Number(gpsPts[0].lng).toFixed(6) } }
      : propertyDetails;
    const payload = {
      aiReview,
      clientName: clientName || 'Unknown Client',
      clientFatherName: clientFatherName,
      bankName: bankName || '',
      bankBranch: bankBranch,
      bankDistrict: bankDistrict,
      propertyDetails: withGps,
      locationData: locationData,
      sitePhotos: siteImages.map(img => img.url),
      photoHashes: siteImages.map(img => img.hash).filter(Boolean),
      documents: payloadDocs,
      signatureDataUrl: signatureDataUrl || signatureUploadUrl || '',
      siteSelfie: siteSelfie?.url || '',
      status: editingCaseId ? 'Reviewing' : 'Pending',
      assignedEngineerId: currentUser?.id || 'UNASSIGNED',
      assignedEngineerName: currentUser?.name || currentUser?.username || 'Unknown Engineer'
    };

    // If device is offline, immediately queue offline
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      try {
        await queueOfflineCase(payload, editingCaseId, draftKey); // the draft stays until the upload succeeds
        const formattedOfflineCase = {
          id: editingCaseId || `OFFLINE-${Date.now().toString().slice(-6)}`,
          title: (payload.clientName && payload.bankName) ? `${payload.clientName} - ${payload.bankName}` : payload.clientName,
          type: payload.propertyDetails?.propertyType || 'Standard Appraisal',
          date: new Date().toLocaleDateString(),
          status: 'Pending Sync'
        };
        if (onCaseSaved) onCaseSaved(formattedOfflineCase, !!editingCaseId);
        toast.success('No signal — saved on this phone. It uploads by itself when you are back online.', { duration: 6000 });
        closeModal();
        return;
      } catch (queueErr) {
        toast.error(`Failed to save offline: ${queueErr.message}`);
        return;
      }
    }

    try {
      let response;
      if (editingCaseId) {
        response = await fetch(`${API_BASE_URL}/api/cases/${editingCaseId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
      } else {
        response = await fetch(`${API_BASE_URL}/api/cases`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
      }
      
      if (!response.ok) {
        // The server answered and refused: show why and keep the form open (this is not a network problem)
        const errData = await response.json().catch(() => ({}));
        const why = errData.details || errData.error || response.statusText || 'The server could not save this case.';
        toast.error(why, { duration: 7000 });
        return;
      }
      
      const newCase = await response.json();
      
      localforage.removeItem(draftKey); // Clear draft on success
      if (editingCaseId) queuedItemFor(editingCaseId).then(q => q && dropQueued(q.syncId)).catch(() => {}); // an older waiting copy is replaced by this one
      
      const formattedNewCase = {
        ...newCase, // name, file number, bank… so the case list shows it correctly straight away
        id: newCase.id,
        client: newCase.clientName || 'Client',
        bank: newCase.bankName || '',
        fileNumber: newCase.fileNumber || '',
        title: (newCase.clientName && newCase.bankName) ? `${newCase.clientName} - ${newCase.bankName}` : newCase.clientName,
        type: newCase.propertyDetails?.propertyType || 'Standard Appraisal',
        date: new Date(newCase.createdAt).toLocaleDateString(),
        status: newCase.status
      };
      
      if (editingCaseId) {
        if (onCaseSaved) onCaseSaved(formattedNewCase, true);
        toast.success('Case submitted for review.');
        
        // Notify Admin
        fetch(`${API_BASE_URL}/api/notifications`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetUser: 'ADMIN',
            title: 'Case Submitted',
            message: `${currentUser?.name} has submitted Case #${editingCaseId} for review.`
          })
        }).catch(err => console.error(err));
        
      } else {
        if (onCaseSaved) onCaseSaved(formattedNewCase, false);
        toast.success(`Case successfully created and saved for ${clientName} (${bankName})!`);
      }
      
      closeModal();
    } catch (err) {
      console.warn('Network error while saving case, saving to offline queue:', err);
      try {
        await queueOfflineCase(payload, editingCaseId, draftKey); // the draft stays until the upload succeeds
        const formattedOfflineCase = {
          id: editingCaseId || `OFFLINE-${Date.now().toString().slice(-6)}`,
          title: (payload.clientName && payload.bankName) ? `${payload.clientName} - ${payload.bankName}` : payload.clientName,
          type: payload.propertyDetails?.propertyType || 'Standard Appraisal',
          date: new Date().toLocaleDateString(),
          status: 'Pending Sync'
        };
        if (onCaseSaved) onCaseSaved(formattedOfflineCase, !!editingCaseId);
        toast.success('No signal — saved on this phone. It uploads by itself when you are back online.', { duration: 7000 });
        closeModal();
      } catch (fallbackErr) {
        console.error(fallbackErr);
        toast.error("Error saving case: " + err.message);
      }
    }
  };

  useEffect(() => { if (submitAfterReview) { setSubmitAfterReview(false); handleCreateCase(); } }, [submitAfterReview]); // eslint-disable-line react-hooks/exhaustive-deps

  const closeModal = () => {
    stopCamera();
    aiReviewRef.current = null;
    Object.values(uploadedDocs).flat().forEach(page => {
      if (page.url && page.url.startsWith('blob:')) URL.revokeObjectURL(page.url);
    });
    
    setModalStep(0);
    setClientName(''); setLockedFields({ clientName: false, bankName: false, bankBranch: false });
    setClientFatherName('');
    setBankName('');
    setBankBranch('');
    setBankDistrict('');
    setShowBankDropdown(false);
    setExtractedData(null);
    setSiteImages([]);
    setLocationData('Fetching location...');
    setPropertyDetails({ boundariesDoc: { north: '', south: '', east: '', west: '' }, boundariesActual: { north: '', south: '', east: '', west: '' }, buildingAge: '', flooringType: '', structureType: '', roadWidth: '', propertyType: '', roadType: '', plotType: '', deedNo: '', deedYear: '', netExtent: '', surveyNo: '', plotNo: '', khathaNo: '', assessmentNo: '', doorNo: '', approvalPlanNo: '', approvalPlanDate: '', builderName: '', managingPartner: '', flatNo: '', floorNo: '', additionsWork: [], siteValue: { plinthArea: '', floors: [{ id: 'gf', label: 'Ground Floor (GF)', value: '' }] } });
    setUploadedDocs({
      saleDeed: [],
      buildingPlan: [],
      propertyTax: [],
      marketValue: [],
      layoutPlan: []
    });
    setScanningDocs({});
    setActiveDocUpload(null);
    setSiteSelfie(null);
    setSignatureDataUrl(null);
    setSignatureUploadUrl(null);
    setActiveSignatureTab('draw');
    setTermsAccepted(false);
    setShowSubmitModal(false);
    setShowSummaryDocs(false);
    setShowSummaryImages(false);
    if (onClose) onClose();
  };



  const handleSiteImageUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    if (e.target) e.target.value = null;
    if (files.length === 0) return;
    let count = siteImages.length;
    const seen = new Set(siteImages.map(i => i.hash).filter(Boolean));
    for (const file of files) {
      if (count >= MAX_SITE_PHOTOS) {
        showValidationError(`⚠️ PHOTO LIMIT REACHED\nA case can have at most ${MAX_SITE_PHOTOS} site photos. "${file.name}" and any after it were not added.`);
        break;
      }
      if (!/^image\/(jpeg|jpg|png|webp|heic|heif)$/i.test(file.type)) {
        showValidationError(`⚠️ NOT A PHOTO\n"${file.name}" is not a photo. Site images must be JPG / PNG photos of the property.`);
        continue;
      }
      try {
        const buf = await file.arrayBuffer();
        const hash = await fileHash(buf);
        if (seen.has(hash)) {
          showValidationError(`🚫 DUPLICATE PHOTO\n"${file.name}" is already added to this case.`);
          continue;
        }
        const dupRes = await fetch(`${API_BASE_URL}/api/cases/check-duplicates`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ hashes: [hash], caseId: editingCaseId || '' }),
        }).catch(() => null);
        const dup = dupRes && dupRes.ok ? await dupRes.json() : null;
        if (dup && dup.duplicates && dup.duplicates.length) {
          showValidationError(`🚫 DUPLICATE PHOTO\n"${file.name}" is already used on case ${dup.duplicates[0].fileNumber}. Take fresh photos at this site.`);
          continue;
        }
        // The phone must have recorded where and when the photo was taken
        const gps = readExifGps(buf);
        if (!gps || !gps.time) {
          showValidationError(`⚠️ NO LOCATION IN PHOTO\n"${file.name}" has no GPS location / time recorded by the camera.\n\nUse "Take Photo" in the app at the site, or turn on location for the phone camera and upload the original photo.`);
          continue;
        }
        const url = URL.createObjectURL(file);
        const canvas = await imageToCanvas(url);
        URL.revokeObjectURL(url);
        const address = await addressFor(gps.lat, gps.lng);
        drawStamp(canvas, { lat: gps.lat, lng: gps.lng, time: gps.time, address,
                            caseLabel: [clientName, bankName].filter(Boolean).join(' · '),
                            engineer: currentUser?.name || currentUser?.username || '' });
        const stamped = canvas.toDataURL('image/jpeg', 0.9);
        seen.add(hash);
        count += 1;
        setSiteImages(prev => [...prev, { id: `site_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, hash, url: stamped,
                                          name: file.name, lat: gps.lat, lng: gps.lng, takenAt: gps.time.toISOString(), source: 'gallery' }]);
      } catch (err) {
        showValidationError(`⚠️ PHOTO REJECTED\n${err.message || `"${file.name}" could not be read.`}`);
      }
    }
  };

  // Step 4 → final step. Documents were already checked/extracted when uploaded in Step 2.
  const handleRunSecurityExtraction = () => {
    if (isBuiltProperty(propertyDetails.propertyType) && oldestBuildingAge(propertyDetails) > MAX_BUILDING_AGE) {
      toast.error(tooOldText(oldestBuildingAge(propertyDetails)), { id: 'too-old', duration: 8000 });
      return;
    }
    // Proof of the site visit on every report: the selfie at the site, at least 3 photos, one with GPS
    if (!siteSelfie && !demoOffice) {
      toast.error('Please take your selfie at the site (Take selfie).');
      return;
    }
    if (!sheetMode && uploadedDocs.saleDeed.length === 0) {
      toast.error("The Sale Deed is required. Please upload it in Step 2.", { duration: 5000 });
      setModalStep(2);
      return;
    }
    if (siteImages.length < (demoOffice ? 1 : MIN_SITE_PHOTOS)) {
      toast.error(`Please take at least ${MIN_SITE_PHOTOS} site photos (front, side, road) — ${siteImages.length} so far.`);
      return;
    }
    if (!demoOffice && !siteImages.some((img) => Number.isFinite(Number(img.lat)) && img.lat !== null && img.lat !== '') && !(siteSelfie && Number.isFinite(Number(siteSelfie.lat)))) {
      toast.error('No photo has a GPS location. Turn on location and take the photos with the camera at the site.');
      return;
    }
    if (siteImages.length > MAX_SITE_PHOTOS) {
      toast.error(`At most ${MAX_SITE_PHOTOS} site images are allowed.`);
      return;
    }
    setModalStep(7);
  };

  // Assistive Touch while a case is open: speak the details, take a site photo, take the selfie — one tap from anywhere
  const caseOpen = modalStep > 0 && modalStep !== 7;
  useProvideScreenActions('case-form', caseOpen ? [
    { key: 'speak', label: 'Speak details', Icon: Mic, run: () => { if (sheetMode) setModalStep(8); else { setModalStep(3); setTimeout(() => setStep3Phase('site'), 0); } } },
    { key: 'photo', label: `Photo ${siteImages.length}/${MIN_SITE_PHOTOS}+`, Icon: CameraIcon, run: () => { setModalStep(4); setTimeout(() => startCamera('SITE_IMAGES'), 50); }, disabled: siteImages.length >= MAX_SITE_PHOTOS },
    { key: 'selfie', label: siteSelfie ? 'Selfie again' : 'Selfie', Icon: UserRound, run: () => { setModalStep(4); setTimeout(() => startCamera('SITE_SELFIE'), 50); } },
  ] : [], [caseOpen, sheetMode, siteImages.length, !!siteSelfie]);

  if (!isOpen && modalStep === 0 && !showDraftPrompt) return null;

  return (
    <>
      {reviewBusy && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 11000, background: 'rgba(11,21,51,.88)', color: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, textAlign: 'center', padding: 24 }} data-no-reach>
          <div style={{ width: 'min(400px, calc(100vw - 32px))', textAlign: 'left', maxHeight: '92vh', overflowY: 'auto' }}>
            <WaitCard busy={reviewBusy} title="Gouru AI is checking your case" expectSec={30}
              stages={['Comparing your entries with the documents…', 'Running the valuer checks…', 'Looking for anything doubtful…', 'If anything needs your answer, Gouru AI will call you…']} />
          </div>
        </div>
      )}
      {reviewQuestions && (
        <AiReviewCall
          questions={reviewQuestions}
          onApply={applyReview}
          onFinish={finishReview}
          onCancel={() => { setReviewQuestions(null); toast('Not submitted. Submit again when you are ready for the Gouru AI call.', { icon: '📞' }); }}
        />
      )}
      {showDraftPrompt && (
          <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px', animation: 'fadeIn 0.2s ease-out' }}>
            <div className="native-card" style={{ width: '100%', maxWidth: '400px' }}>
              <h3 style={{ margin: '0 0 16px 0', fontSize: '18px', fontWeight: '700' }}>Resume Draft?</h3>
              <p style={{ color: 'var(--text-muted)', fontSize: '14px', marginBottom: '24px', lineHeight: '1.5' }}>
                You have an unfinished case for <strong>{showDraftPrompt.clientName || 'an Unknown Client'}</strong>. Would you like to resume where you left off?
              </p>
              <div style={{ display: 'flex', gap: '12px', flexDirection: 'column' }}>
                <button className="btn-primary" onClick={() => handleResumeDraft(showDraftPrompt)}>Resume Draft</button>
                <button className="btn-secondary" style={{ color: '#ef4444', borderColor: '#ef4444' }} onClick={handleDiscardDraft}>Discard & Start Fresh</button>
              </div>
            </div>
          </div>
        )}

      {/* Full Screen Image Preview Modal */}
      {previewImage && (() => {
        const previewInfo = getPageDisplayInfo(previewImage, 0);
        return (
          <div role="dialog" aria-modal="true" aria-label="Document preview" data-no-reach style={{
            position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.92)', zIndex: 9999,
            display: 'flex', flexDirection: 'column', animation: 'fadeIn 0.2s ease-out'
          }}>
            <div style={{ padding: 'calc(env(safe-area-inset-top, 0px) + 10px) 12px 10px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, color: 'white', backgroundColor: 'rgba(15, 23, 42, 0.9)', backdropFilter: 'blur(8px)', borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, maxWidth: '85%' }}>
                <span style={{
                  backgroundColor: previewInfo.isPdf ? '#ef4444' : '#3b82f6',
                  color: 'white',
                  fontWeight: '700',
                  fontSize: '11px',
                  padding: '2px 8px',
                  borderRadius: '4px',
                  letterSpacing: '0.5px'
                }}>
                  {previewInfo.ext}
                </span>
                <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                  <span style={{ fontWeight: '600', fontSize: '14px', textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }} title={previewInfo.name}>
                    {previewInfo.name}
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '11px', color: '#94a3b8', flexWrap: 'wrap' }}>
                    {previewInfo.size && <span>{previewInfo.size}</span>}
                    {previewInfo.uploadedAt && <span>• Uploaded: {previewInfo.uploadedAt}</span>}
                    {previewInfo.isPdf && (previewImage.pageCount || numPdfPages) && (
                      <span>• {previewImage.pageCount || numPdfPages} Page{(previewImage.pageCount || numPdfPages) > 1 ? 's' : ''}</span>
                    )}
                  </div>
                </div>
              </div>
              <button 
                type="button"
                onClick={() => { setPreviewImage(null); setNumPdfPages(null); }} 
                style={{ flex: '0 0 44px', width: 44, height: 44, background: 'rgba(255,255,255,0.16)', border: 'none', color: 'white', cursor: 'pointer', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', touchAction: 'manipulation' }}
                title="Close"
                aria-label="Close preview"
              >
                <X size={22} strokeWidth={2.6} />
              </button>
            </div>
          <div style={{ flex: 1, minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '12px 12px calc(env(safe-area-inset-bottom, 0px) + 12px)', overflow: 'hidden' }}>
            {isWordFile(previewImage) ? (
              <div style={{ color: 'white', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '14px' }}>
                <FileText size={56} color="#60a5fa" />
                <div style={{ fontSize: '15px', maxWidth: '320px', lineHeight: 1.5 }}>Word document — checked by Gouru AI on the server. Open it in Word or another app to view.</div>
                <a href={resolveDocUrl(previewImage.url)} target="_blank" rel="noreferrer" style={{ background: '#2563eb', color: 'white', padding: '10px 18px', borderRadius: '10px', fontWeight: 600, textDecoration: 'none' }}>Open / download</a>
              </div>
            ) : previewImage.isPdf ? (
              <div className="doc-scroll" style={{ width: '100%', height: '100%', minHeight: 0, overflowY: 'auto', overflowX: 'auto', WebkitOverflowScrolling: 'touch', overscrollBehavior: 'contain', touchAction: 'pan-x pan-y pinch-zoom', backgroundColor: '#222', borderRadius: '8px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '16px', padding: '16px 0' }}>
                <Document 
                  file={resolveDocUrl(previewImage.url)} 
                  onLoadSuccess={({ numPages }) => setNumPdfPages(numPages)}
                  loading={<div style={{ color: 'white', display: 'flex', alignItems: 'center', gap: '8px', marginTop: '40px' }}><Loader2 className="spin" /> Loading PDF...</div>}
                >
                  {Array.from(new Array(numPdfPages || 0), (el, index) => (
                    <div key={`page_${index + 1}`} style={{ marginBottom: '16px', boxShadow: '0 4px 12px rgba(0,0,0,0.5)' }}>
                      <Page pageNumber={index + 1} width={Math.min(window.innerWidth - 64, 600)} renderTextLayer={false} renderAnnotationLayer={false} />
                      <div style={{ color: '#888', textAlign: 'center', fontSize: '12px', marginTop: '8px' }}>Page {index + 1} of {numPdfPages}</div>
                    </div>
                  ))}
                </Document>
              </div>
            ) : (
              <div className="doc-scroll" style={{ width: '100%', height: '100%', minHeight: 0, overflow: 'auto', WebkitOverflowScrolling: 'touch', overscrollBehavior: 'contain', touchAction: 'pan-x pan-y pinch-zoom', display: 'flex' }}>
                <img src={resolveDocUrl(previewImage.url)} alt="Preview" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', borderRadius: '8px', margin: 'auto' }} />
              </div>
            )}
          </div>
        </div>
      );
    })()}

    {/* Multi-Step Modal */}
    {modalStep > 0 && (
      <div style={{
        position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', 
        zIndex: 200, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end',
        animation: 'fadeIn 0.2s ease-out'
      }}>
        <div style={{
          backgroundColor: 'var(--bg-app)', borderTopLeftRadius: '20px', borderTopRightRadius: '20px',
          // Phones: the bottom buttons clear the home bar, and the sheet stops below the status bar / Dynamic Island
          padding: 'clamp(14px, 3.5vw, 24px)', paddingBottom: 'calc(clamp(14px, 3.5vw, 24px) + env(safe-area-inset-bottom, 0px))',
          animation: 'slideUp 0.3s ease-out', minHeight: '350px', maxHeight: 'min(92vh, calc(100dvh - env(safe-area-inset-top, 0px) - 12px))', display: 'flex', flexDirection: 'column'
        }}>
          
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexShrink: 0, gap: '8px' }}>
            {/* Back button — left side */}
            {modalStep > 1 ? (
              <button
                onClick={() => { if (modalStep === 3 && step3Phase === 'site') { setStep3Phase('check'); return; } setModalStep(prev => (prev === 8 ? 1 : prev === 4 && sheetMode ? 8 : prev === 7 ? 4 : prev - 1)); }}
                style={{
                  background: 'none', border: 'none', cursor: 'pointer',
                  display: 'flex', alignItems: 'center', gap: '2px',
                  color: 'var(--primary)', fontWeight: '600', fontSize: '13px',
                  padding: '4px 6px', borderRadius: '8px',
                  transition: 'background 0.15s', flexShrink: 0
                }}
                onMouseOver={e => e.currentTarget.style.backgroundColor = 'rgba(3,70,200,0.08)'}
                onMouseOut={e => e.currentTarget.style.backgroundColor = 'transparent'}
              >
                <ChevronLeft size={18} /> Back
              </button>
            ) : (
              <div style={{ width: '36px', flexShrink: 0 }} />
            )}

            {/* Step title — center */}
            <h2 style={{ fontSize: 'clamp(14px, 4vw, 18px)', fontWeight: '700', margin: 0, textAlign: 'center', flex: 1, minWidth: 0, lineHeight: 1.3, color: 'var(--text-primary)' }}>
              {modalStep === 1 && (editingCaseId ? "Case Setup" : "New Case Setup")}
              {modalStep === 2 && "Official Legal Documents"}
              {modalStep === 8 && "Office Data Sheet"}
              {modalStep === 3 && (step3Phase === 'check' ? "Check Document Details" : "Site Details")}
              {modalStep === 4 && "Site Images"}
              {modalStep === 5 && "Document Extraction"}
              {modalStep === 6 && "Extracted Data"}
              {modalStep === 7 && "Final Review & Digital Signature"}
            </h2>

            {/* Close button — right side */}
            <button onClick={closeModal} style={{ background: 'none', border: 'none', cursor: 'pointer', width: '36px', height: '36px', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', flexShrink: 0 }}>
              <X size={22} color="var(--text-muted)" />
            </button>
          </div>

            {/* Step-by-step progress */}
            {modalStep >= 1 && (
              <CaseStepper
                steps={sheetMode ? (audioMode ? SHEET_STEPS.map((x) => (x.id === 'sheet' ? { ...x, short: 'Audio', hint: 'Speak the details or upload a recording, then check what Gouru AI filled.' } : x)) : SHEET_STEPS) : undefined}
                current={sheetMode ? sheetStepIndex(modalStep) : stepIndex(modalStep, step3Phase)}
                onGo={(i) => {
                  if (sheetMode) { setModalStep([1, 8, 4][i] || 1); return; }
                  // Only finished steps can be tapped: go back to them
                  if (i <= 1) { setModalStep(i + 1); return; }
                  if (i === 2) { setModalStep(3); setStep3Phase('check'); return; }
                  if (i === 3) { setModalStep(3); setTimeout(() => setStep3Phase('site'), 0); return; }
                  if (i === 4) setModalStep(4);
                }}
              />
            )}

            {modalStep === 8 && (
              <OfficeSheetStep
                voiceKey={`voice:${currentUser?.id || 'me'}:${editingCaseId || 'new'}:sheet`}
                sheet={sheet}
                setSheet={setSheet}
                coOwners={readCoOwners(propertyDetails.report)}
                setCoOwners={(list) => setPropertyDetails((prev) => ({ ...prev, report: writeCoOwners(prev.report, list) }))}
                sheetFiles={sheetFiles}
                setSheetFiles={setSheetFiles}
                audioMode={audioMode}
                initialVoice={voiceMeta}
                recordings={(uploadedDocs.voiceNotes || []).length}
                onVoiceNote={addVoiceNote}
                locked={lockedFields}
                banks={bankRecords}
                bankName={bankName}
                setBankName={setBankName}
                onSheetVoice={applySheetVoice}
                onNext={finishSheet}
                onPreview={(f) => setPreviewImage(f)}
              />
            )}

            {/* STEP 1: Case Setup */}
            {modalStep === 1 && (
              <Step1CaseSetup
                top={<>
                  {/* Office sheet route: offered when the Super Admin has switched it on for this branch */}
                  {bypassAllowed && (
              <div className="ems">
                <div className="ems-t">How will you fill this case?</div>
                <div className="ems-row">
                  <button type="button" className={!sheetMode ? 'on' : ''} onClick={() => setEntryMode('docs')}>
                    <b>Upload documents</b><small>5 documents, check, site details</small>
                  </button>
                  <button type="button" className={sheetMode && !audioMode ? 'on' : ''} onClick={() => setEntryMode('sheet')}>
                    <b>Office sheet</b><small>Upload the filled sheet, photos + selfie</small>
                  </button>
                  <button type="button" className={audioMode ? 'on' : ''} onClick={() => setEntryMode('audio')}>
                    <b><Mic size={15} style={{ verticalAlign: '-2px', marginRight: 4 }} />Audio</b><small>Upload a recording or speak the details</small>
                  </button>
                </div>
                <style>{`
                  .ems { margin: -4px 0 14px; }
                  .ems-t { font-size: 13px; font-weight: 800; color: #475569; margin-bottom: 7px; }
                  .ems-row { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
                  @media (max-width: 560px) { .ems-row { grid-template-columns: 1fr 1fr; } .ems-row button:last-child { grid-column: 1 / -1; } }
                  .ems-row button { text-align: left; border: 1.5px solid #cbd5e1; background: #fff; border-radius: 12px; padding: 10px 12px; cursor: pointer; font-family: inherit; display: flex; flex-direction: column; gap: 2px; }
                  .ems-row button b { font-size: 14.5px; color: #0f172a; }
                  .ems-row button small { font-size: 12px; color: #64748b; line-height: 1.3; }
                  .ems-row button.on { border-color: #2563eb; background: #eff6ff; box-shadow: 0 0 0 3px rgba(37,99,235,.12); }
                  .ems-row button.on b { color: #1d4ed8; }
                  body.dark-theme .ems-row button { background: #1c1c1e; border-color: #3a3a3c; } body.dark-theme .ems-row button b { color: #fff; }
                  body.dark-theme .ems-row button.on { background: rgba(10,132,255,.16); border-color: #0a84ff; box-shadow: 0 0 0 3px rgba(10,132,255,.22); } body.dark-theme .ems-row button.on b { color: #64b5ff; } body.dark-theme .ems-t { color: #aeaeb2; }
                `}</style>
              </div>
                  )}
                  {audioMode && (
                    <div style={{ marginBottom: 14 }}>
                      <VoiceSheetFill
                        allowUpload
                        big
                        apply={applyAudio}
                        onVoiceNote={addVoiceNote}
                        missing={[...(!clientName.trim() ? ['Client name'] : []), ...(!bankName ? ['Bank'] : []), ...(!propertyDetails.propertyType ? ['Report type'] : []), ...sheetMissing({ ...EMPTY_SHEET, ...sheet, propertyType: sheet.propertyType || propertyDetails.propertyType || '' })]}
                        storeKey={`voice:${currentUser?.id || 'me'}:${editingCaseId || 'new'}:setup`}
                        example="Client Siva, S/o Ramaiah, bank APGB, branch Kadapa Main, district Kadapa, open site, deed number 123 by 2025, survey number 114, east road, west house of Ramaiah…"
                      />
                    </div>
                  )}
                  {editingCaseId && <div style={{ marginBottom: 12 }}><TellCustomer caseId={editingCaseId} /></div>}
                </>}
                propertyTypes={propertyTypes}
                propertyType={propertyDetails.propertyType || ''}
                setPropertyType={(v) => setPropertyDetails(prev => ({ ...prev, propertyType: v }))}
                clientName={clientName}
                setClientName={setClientName}
                lockedFields={lockedFields}
                clientFatherName={clientFatherName}
                setClientFatherName={setClientFatherName}
                coOwners={readCoOwners(propertyDetails.report)}
                setCoOwners={(list) => setPropertyDetails((prev) => ({ ...prev, report: writeCoOwners(prev.report, list) }))}
                maxCoOwners={MAX_CO_OWNERS}
                officeName={currentUser?.branchInfo?.name || ''}
                bankName={bankName}
                setBankName={setBankName}
                bankBranch={bankBranch}
                setBankBranch={setBankBranch}
                bankDistrict={bankDistrict}
                setBankDistrict={setBankDistrict}
                showBankDropdown={showBankDropdown}
                setShowBankDropdown={setShowBankDropdown}
                availableBanks={availableBanks}
                bankRecords={bankRecords}
                availableDistricts={availableDistricts}
                handleAddCustomBank={handleAddCustomBank}
                handleNextToUpload={handleNextToUpload}
              />
            )}

            {/* STEP 2: Official Legal Documents */}
            {modalStep === 2 && (
              <Step2LegalDocs
                uploadedDocs={uploadedDocs}
                scanningDocs={scanningDocs}
                docErrors={docErrors}
                scanProgress={scanProgress}
                setDocErrors={setDocErrors}
                clientName={clientName}
                nameLocked={Boolean(lockedFields.clientName)}
                onUseOwnerName={(name) => { setClientName(name); toast.success(`Customer name changed to “${name}”. Choose the deed again.`, { duration: 4000 }); }}
                setScanningDocs={setScanningDocs}
                activeDocUpload={activeDocUpload}
                setActiveDocUpload={setActiveDocUpload}
                activeDocUploadRef={activeDocUploadRef}
                fileInputRef={fileInputRef}
                isCameraActive={isCameraActive}
                videoRef={videoRef}
                startCamera={startCamera}
                stopCamera={stopCamera}
                captureDocument={captureDocument}
                handleSimulateUpload={handleSimulateUpload}
                handleDeletePage={handleDeletePage}
                setPreviewImage={setPreviewImage}
                extractedDocsMeta={extractedDocsMeta}
                handleNextToPropertyDetails={handleNextToPropertyDetails}
              />
            )}

            {/* STEP 3: Property Details */}
            {modalStep === 3 && step3Phase === 'check' && (
              <Step3CheckDetails
                voiceApply={applyVoiceToCase}
                onVoiceNote={addVoiceNote}
                voiceKey={`voice:${currentUser?.id || 'me'}:${editingCaseId || 'new'}:check`}
                propertyDetails={propertyDetails}
                setPropertyDetails={setPropertyDetails}
                setManuallyModifiedFields={setManuallyModifiedFields}
                onNext={async () => {
                  const miss = missingDocDetails(propertyDetails);
                  if (miss.length && !(await askConfirm({ title: 'Some details are missing', message: `• ${miss.join('\n• ')}\n\nYou can add them later, before you submit.`, confirmText: 'Continue anyway', cancelText: 'Fill them now' }))) return;
                  setStep3Phase('site');
                }}
              />
            )}
            {modalStep === 3 && step3Phase === 'site' && (
              <Step3PropertyDetails
                siteMode
                propertyDetails={propertyDetails}
                setPropertyDetails={setPropertyDetails}
                propertyTypes={propertyTypes}
                plotTypes={plotTypes}
                roadTypes={roadTypes}
                structureTypes={structureTypes}
                flooringTypes={flooringTypes}
                renderFieldBadge={renderFieldBadge}
                renderConflictOptions={renderConflictOptions}
                setManuallyModifiedFields={setManuallyModifiedFields}
                handleNextToSiteImages={handleNextToSiteImages}
                bankName={bankName}
                caseId={editingCaseId || ''}
              />
            )}

            {/* STEP 4: Site Images */}
            {modalStep === 4 && sheetMode && sheetReadCount > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', margin: '0 0 12px', borderRadius: 12, background: '#ecfdf5', border: '1px solid #a7f3d0' }}>
                <span style={{ flex: 1, fontSize: 13.5, color: '#065f46', lineHeight: 1.35 }}><b>{sheetReadCount} details read from the office sheet.</b> Take the site photos and selfie next.</span>
                <button type="button" onClick={() => setModalStep(8)} style={{ flexShrink: 0, border: 'none', background: '#fff', color: '#047857', fontWeight: 700, fontSize: 13.5, padding: '8px 12px', borderRadius: 10, cursor: 'pointer', fontFamily: 'inherit' }}>Review sheet</button>
              </div>
            )}
            {modalStep === 4 && (
              <Step4SiteImages
                siteImages={siteImages}
                setSiteImages={setSiteImages}
                siteImageFileInputRef={siteImageFileInputRef}
                handleSiteImageUpload={handleSiteImageUpload}
                isCameraActive={isCameraActive}
                startCamera={startCamera}
                stopCamera={stopCamera}
                captureDocument={captureDocument}
                videoRef={videoRef}
                setPreviewImage={setPreviewImage}
                handleRunSecurityExtraction={handleRunSecurityExtraction}
                propertyType={propertyDetails.propertyType}
                needSelfie={sheetMode}
                siteSelfie={siteSelfie}
                onTakeSelfie={() => startCamera('SITE_SELFIE')}
                onRemoveSelfie={() => setSiteSelfie(null)}
                selfieCamera={activeDocUpload === 'SITE_SELFIE'}
              />
            )}
            {/* Valocity banks: the files that go to the Valocity portal (Gouru Autofill extension) — only these */}
            {modalStep === 4 && editingCaseId && isValocityBank(bankRecords, bankName) && (
              <ValocityFilesCard
                portal={portalOfBank(bankRecords, bankName)}
                caseInfo={{ id: editingCaseId, clientName, fileNumber: caseStampRef.current && /\//.test(caseStampRef.current) ? caseStampRef.current : '' }}
                documents={uploadedDocs}
                photos={siteImages}
              />
            )}

            {/* STEP 5 & 6: Document Analysis & Extracted Data Review */}
            {(modalStep === 5 || modalStep === 6) && (
              <Step5ExtractedDataReview
                modalStep={modalStep}
                setModalStep={setModalStep}
                clientName={clientName}
                bankName={bankName}
                propertyDetails={propertyDetails}
                extractedData={extractedData}
                setIsDocumentVerified={setIsDocumentVerified}
              />
            )}

            {/* STEP 7: Final Review & Digital Signature */}
            {modalStep === 7 && (
              <Step6FinalReviewSignature
                missingDocs={missingRequiredDocs}
                preChecks={preChecks}
                onFixCheck={(step) => {
                  if (step === 'photos') { setModalStep(4); return; }
                  if (sheetMode) { setModalStep(8); return; }
                  setStep3Phase(step === 'check' ? 'check' : 'site');
                  setModalStep(3);
                }}
                onGoToDocs={() => setModalStep(sheetMode ? 8 : 2)}
                clientName={clientName}
                bankName={bankName}
                propertyDetails={propertyDetails}
                uploadedDocs={uploadedDocs}
                siteImages={siteImages}
                showSummaryDocs={showSummaryDocs}
                setShowSummaryDocs={setShowSummaryDocs}
                showSummaryImages={showSummaryImages}
                setShowSummaryImages={setShowSummaryImages}
                setPreviewImage={setPreviewImage}
                setModalStep={setModalStep}
                activeSignatureTab={activeSignatureTab}
                setActiveSignatureTab={setActiveSignatureTab}
                sigCanvas={sigCanvas}
                signatureUploadUrl={signatureUploadUrl}
                setSignatureUploadUrl={setSignatureUploadUrl}
                setSignatureDataUrl={setSignatureDataUrl}
                termsAccepted={termsAccepted}
                setTermsAccepted={setTermsAccepted}
                showSubmitModal={showSubmitModal}
                setShowSubmitModal={setShowSubmitModal}
                handleCreateCase={handleCreateCase}
                savedSignature={savedSignature}
                onSignatureSaved={setSavedSignature}
                onReviewReport={editingCaseId ? openReportReview : undefined}
                bankValues={bankValues}
                valuerId={propertyDetails.valuerId || ''}
                onValuerChange={(id) => setPropertyDetails((prev) => (prev.valuerId === id ? prev : { ...prev, valuerId: id }))}
                bankFormat={(bankRecords.find((b) => b.name === bankName) || {}).format || ''}
              />
            )}

          </div>
        </div>
      )}

      {reviewSignature !== null && editingCaseId && (
        <ReportViewer
          title="Check the bank report"
          subtitle={`${clientName || 'Client'} · ${bankName || ''} — this is exactly what the bank receives`}
          fileName={reportFileName({ clientName, fileNumber: caseStampRef.current && /\//.test(caseStampRef.current) ? caseStampRef.current : '', id: editingCaseId })}
          load={() => fetchReport(`${API_BASE_URL}/api/cases/${editingCaseId}/report-preview`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              clientName, clientFatherName, bankName, bankBranch, bankDistrict,
              propertyDetails,
              sitePhotos: siteImages.map(img => img.url),
              signatureDataUrl: reviewSignature || signatureUploadUrl || '',
            }),
          })}
          onClose={() => setReviewSignature(null)}
          footer={(
            <>
              <button type="button" className="btn-secondary" onClick={() => setReviewSignature(null)}>Back to edit</button>
              <button type="button" className="btn-primary" onClick={() => { setReviewSignature(null); handleCreateCase(); }}>Submit report</button>
            </>
          )}
        />
      )}

    </>
  );
}