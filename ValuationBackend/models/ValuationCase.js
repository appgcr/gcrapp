const mongoose = require('mongoose');

const valuationCaseSchema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  // Branch that owns the case, and its official file number (GCR/KDP/2026/11/0001)
  branchId: { type: String, default: null, index: true },
  // Requests sent by a bank employee (BANK login)
  source: { type: String, default: 'GCR' },            // 'BANK' when a bank employee raised it
  requestedBy: {
    id: { type: String, index: true }, name: String, phone: String, email: String,
    bankName: String, bankBranch: String, designation: String,
  },
  requestedAt: { type: Date },
  requestDetails: {                                    // what the bank asked for
    loanPurpose: String, loanAmount: String, propertyAddress: String, surveyNo: String,
    extent: String, contactPerson: String, contactPhone: String, notes: String, urgency: String,
  },
  fileNumber: { type: String, default: '', index: true },
  // Which bank's report format to use (set when the bank is chosen) — see services/reportFormats.js
  reportFormat: { bankKey: String, label: String, bankTemplate: Boolean },
  clientName: { type: String, required: true },
  clientFatherName: { type: String, default: '' },
  bankName: { type: String, default: '' },
  bankBranch: { type: String, default: '' },
  bankDistrict: { type: String, default: '' },
  bankStatus: { type: String, enum: ['Unassigned', 'Assigned'], default: 'Unassigned' },
  
  // New task assignment fields
  clientPhone: { type: String, default: '' },
  address: { type: String, default: '' },
  geo: { type: mongoose.Schema.Types.Mixed, default: null }, // map spot of the deed address (services/caseLocation.js)
  note: { type: String, default: '' },
  inspectionDate: { type: String, default: '' },
  inspectionTime: { type: String, default: '' },
  
  propertyDetails: {
    // Official Registration & Legal
    village: String, // village / area of the property, from the sale deed schedule
    mandal: String,
    district: String, // from the sale deed schedule
    wardNo: String, // from the tax receipt / deed — printed in every bank report
    fathersName: String, // owner's S/o / W/o as read from the deed
    deedNo: String,
    deedYear: String,
    netExtent: String,
    surveyNo: String,
    plotNo: String,
    khathaNo: String,
    assessmentNo: String,
    doorNo: String,
    marketValueAmount: String,
    approvalPlanNo: String,
    approvalPlanDate: String,
    
    // Apartment / Builder specific
    builderName: String,
    managingPartner: String,
    flatNo: String,
    floorNo: String,

    // Additions & Cost Estimates (Dynamic Array)
    additionsWork: [{
      description: String,
      quantity: String,
      rate: Number,
      amount: Number
    }],

    boundariesDoc: { north: String, south: String, east: String, west: String },
    boundariesActual: { north: String, south: String, east: String, west: String },
    dimensionUnit: String,
    dimensionsDoc: { north: String, south: String, east: String, west: String },
    dimensionsActual: { north: String, south: String, east: String, west: String },
    planAreas: { type: mongoose.Schema.Types.Mixed, default: null }, // plinth / floor areas read from the approved plan
    buildingAge: String,
    flooringType: String,
    structureType: String,
    roadWidth: String,
    propertyType: String, // e.g. Apartment, Independent House, Open Agriculture Land, Open Site
    roadType: String,
    plotType: String,
    siteValue: {
      plinthArea: String,
      floors: [{ id: String, label: String, value: String }]
    },
    deedDate: String,
    // 'docs' (5 documents + check + site) or 'sheet' (the filled office data sheet, when the branch allows it)
    entryMode: String,
    // Sheet route only: 'audio' when the details were spoken / an audio recording was uploaded instead of the paper sheet
    sheetSource: String,
    dealType: String, // 'Mortgage' | 'Purchase'
    // Everything read from the office data sheet (applicant / owner, engineers, extents, road affected,
    // tax amount & name, rates, comments, extras …) — the main values are also copied to the fields above
    sheet: { type: mongoose.Schema.Types.Mixed, default: null },
    // The valuer chosen at Submit: 'neelakanta' | 'chanikya' (his letterhead, name and signature on the report)
    valuerId: { type: String, default: '' },
    landRate: String,
    guidelineRate: String,
    // Bank-format details typed by the engineer/admin (ward, village, rates, extras…), keyed by
    // the template's field names — see services/reports/apgb.py
    report: { type: mongoose.Schema.Types.Mixed, default: {} }
  },

  // Gouru AI review call before submit: questions, the engineer's answers, changes made and the call recording
  aiReview: { type: mongoose.Schema.Types.Mixed, default: null },
  // Checks run before submit (services/preCheck.js): shown to the engineer and the reviewing admin
  preCheck: { type: mongoose.Schema.Types.Mixed, default: null },
  // Report sent to the bank automatically after approval (services/reportDelivery.js)
  delivery: { type: mongoose.Schema.Types.Mixed, default: null },
  // Our fee and invoice for this valuation (services/billing.js)
  billing: { type: mongoose.Schema.Types.Mixed, default: null },
  billingCancelled: { type: [mongoose.Schema.Types.Mixed], default: [] }, // earlier invoices that were cancelled
  // Customer told the engineer is on the way
  customerNotified: { type: mongoose.Schema.Types.Mixed, default: null },
  locationData: { type: String, default: '' },
  
  status: { type: String, enum: ['Pending', 'Reviewing', 'Returned', 'Completed', 'Approved', 'Rejected'], default: 'Pending' },
  assignedEngineerId: { type: String, default: 'UNASSIGNED' },
  selfFiled: { type: Boolean, default: false }, // filed by the engineer themself (self case)
  assignedEngineerName: { type: String, default: 'Unknown' },
  rejectionReason: { type: String, default: '' },
  returnedBy: { type: String, default: '' },
  returnedAt: { type: Date, default: null },
  approvedAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now },
  
  documents: { type: mongoose.Schema.Types.Mixed, default: {} },
  sitePhotos: [{ type: String }],
  // Only these files go to the bank's Valocity portal (Gouru Autofill extension): [{ id, name, url, type, size, from, addedAt, addedBy }]
  valocityFiles: { type: [mongoose.Schema.Types.Mixed], default: [] },
  // Revaluation Radar. On an old approved case: { state: 'requested' | 'dismissed', at, by, byName, newCaseId, reason }.
  // On the new case made from it: revaluationOf = the old case id (its documents may be reused).
  reval: { type: mongoose.Schema.Types.Mixed, default: null },
  revaluationOf: { type: String, default: '', index: true },
  // Engineer's selfie at the property (GPS-stamped) — required with the office sheet
  siteSelfie: { type: String, default: '' },
  // Content fingerprints of every uploaded document page and site photo (stops the same file being reused)
  documentHashes: { type: [String], default: [], index: true },
  
  signatureDataUrl: { type: String, default: '' },
  bankId: { type: String, default: null, index: true }, // Settings → Banks (a rename reaches every case)

  // Valuation Calculation Engine Results
  valuation: {
    landRate: { type: Number, default: 0 },
    landValue: { type: Number, default: 0 },
    netExtentSqYards: { type: Number, default: 0 },
    constructionRate: { type: Number, default: 0 },
    replacementCost: { type: Number, default: 0 },
    buildingAge: { type: Number, default: 0 },
    buildingLife: { type: Number, default: 60 },
    depreciationPercent: { type: Number, default: 0 },
    depreciationAmount: { type: Number, default: 0 },
    netStructureValue: { type: Number, default: 0 },
    amenitiesValue: { type: Number, default: 0 },
    fairMarketValue: { type: Number, default: 0 },
    realizableValue: { type: Number, default: 0 },
    distressSaleValue: { type: Number, default: 0 },
    insurableValue: { type: Number, default: 0 },
    reportTotal: { type: Number, default: 0 } // the bank report's total before its 'Say' rounding
  },

  // Audit and Sync Fields
  reconciliationAudit: { type: mongoose.Schema.Types.Mixed, default: {} },
  canonicalMetadata: { type: mongoose.Schema.Types.Mixed, default: {} },
  offlineSyncId: { type: String, default: '' },
  version: { type: Number, default: 1 },

  // Tracking fields
  trackingStatus: { type: String, enum: ['inactive', 'active'], default: 'inactive' },
  currentLocation: {
    lat: { type: Number, default: null },
    lng: { type: Number, default: null },
    lastUpdated: { type: Date, default: null }
  }
});

module.exports = mongoose.model('ValuationCase', valuationCaseSchema);
