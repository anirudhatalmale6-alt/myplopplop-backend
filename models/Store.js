const mongoose = require('mongoose');

const storeSchema = new mongoose.Schema({
  owner: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  name: {
    type: String,
    required: [true, 'Store name is required'],
    trim: true,
    maxlength: 100
  },
  slug: {
    type: String,
    unique: true,
    lowercase: true,
    trim: true
  },
  description: {
    type: String,
    maxlength: 500
  },
  category: {
    type: String,
    /* 24 Nov 2026: beauty (salon/barber/spa), health (clinic), services (consultant/training) = SERVICE shops -
       shown with "Pran Randevou" (Tikè Lakay appointments), never sold through the cart/delivery. */
    enum: ['restaurant', 'supermarket', 'hardware', 'pharmacy', 'wholesale', 'retail', 'bakery', 'other', 'beauty', 'health', 'services'],
    default: 'other'
  },
  logo: String,
  coverImage: String,
  /* 24 Nov 2026: the code that lets a Tikè Lakay appointment page attach itself to this shop (salted hash only;
     the code is shown once, to Jennifer, when she makes it). Without it anybody could publish "appointments" in a
     real shop's name and collect the money. */
  bookingSalt: { type: String, select: false },
  bookingHash: { type: String, select: false },
  bookingSetAt: Date,
  phone: String,
  email: String,
  address: {
    street: String,
    city: String,
    department: String,
    coordinates: {
      type: { type: String, enum: ['Point'], default: 'Point' },
      coordinates: { type: [Number], default: [0, 0] } // [lng, lat]
    }
  },
  openingHours: {
    monday: { open: String, close: String, closed: { type: Boolean, default: false } },
    tuesday: { open: String, close: String, closed: { type: Boolean, default: false } },
    wednesday: { open: String, close: String, closed: { type: Boolean, default: false } },
    thursday: { open: String, close: String, closed: { type: Boolean, default: false } },
    friday: { open: String, close: String, closed: { type: Boolean, default: false } },
    saturday: { open: String, close: String, closed: { type: Boolean, default: false } },
    sunday: { open: String, close: String, closed: { type: Boolean, default: true } }
  },
  deliveryOptions: {
    selfPickup: { type: Boolean, default: true },
    delivery: { type: Boolean, default: true },
    deliveryFee: { type: Number, default: 0 },
    freeDeliveryMin: { type: Number, default: 0 }, // minimum order for free delivery
    estimatedDeliveryMins: { type: Number, default: 45 }
  },
  commissionRate: {
    type: Number,
    default: 10, // 10% platform commission
    min: 0,
    max: 50
  },
  /* 15 Oct 2026: the merchant's acceptance of the revised MyPlopPlop pricing
     (utils/marketFees.js). Jeffery: "We must notify merchants and obtain
     acceptance of the revised pricing before applying it to their future
     sales." The seller fee applies only when pricingAcceptedVersion is the
     current version, and only to orders placed after pricingAcceptedAt. */
  pricingAcceptedVersion: { type: String, default: '' },
  pricingAcceptedAt: Date,
  pricingAcceptedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  rating: {
    average: { type: Number, default: 0, min: 0, max: 5 },
    count: { type: Number, default: 0 }
  },
  stats: {
    totalOrders: { type: Number, default: 0 },
    totalRevenue: { type: Number, default: 0 },
    totalProducts: { type: Number, default: 0 }
  },
  status: {
    type: String,
    enum: ['pending', 'active', 'suspended', 'closed'],
    default: 'active'
  },
  isVerified: { type: Boolean, default: false },
  /* 2 Dec 2026 (Jeffery, Zeelee by Michel Chataigne): the premium DESIGNER BOUTIQUE template. When enabled,
     the shop opens as boutique.html (portrait, biography, achievements, videos, lookbook). Reusable for any
     designer: the merchant fills it in Settings. Cleaned by utils/designer.js before it is saved. */
  designer: {
    enabled: { type: Boolean, default: false },
    name: String,
    tagline: { kr: String, fr: String, en: String },
    portrait: String,
    bio: { kr: String, fr: String, en: String },
    achievements: [String],
    videos: [{ _id: false, url: String, title: String }],
    gallery: [String],
    whatsapp: String,
    accent: String
  },
  /* 4 Nov 2026 (Jeffery, "MYPLOPPLOP — YES, APPROVED"): a business an Ajan registers from LajanMaker waits
     for Jennifer (status 'pending', not public, no orders) until she approves it. Absent on stores created
     before that - those stay exactly as they were (review.* is only her note on them). Hidden from every
     store answer by default (select:false): agent phone, decisions and notes are staff-only. The owner's
     ID photo is NOT here at all - models/MerchantDocument.js. */
  verification: {
    type: new mongoose.Schema({
      state: { type: String, enum: ['pending', 'fix', 'approved', 'rejected'] },
      source: String,
      agentPhone: String,
      agentCode: String,
      fixDocs: [String],
      fixNote: String,
      reason: String,
      decidedBy: String,
      decidedAt: Date,
      welcomeBy: String,
      welcomeAt: Date,
      review: { state: String, by: String, at: Date, note: String },
      /* 4 Nov 2026 (Jeffery, PATENTE): has = 'yes' | 'no' | '' (not answered, e.g. LajanMaker 88). fy = the
         START year of the fiscal year printed on the certificate ("Exercice Fiscal 2025-2026" → 2025); a Patente
         has no expiry date. state: none | pending (to check) | fix (correction asked) | verified (by Jennifer). */
      patente: { has: String, number: String, fy: Number, state: String, note: String, by: String, at: Date },
      /* "Mwen bezwen asistans": a formalization lead for Jennifer. state: new | contacted | done */
      assist: { asked: Boolean, at: Date, state: String, note: String, by: String, doneAt: Date },
      history: [{ _id: false, at: { type: Date, default: Date.now }, by: String, action: String, note: String }]
    }, { _id: false }),
    select: false
  },
  /* 4 Nov 2026 (Jeffery, PATENTE): the PUBLIC badge, written only by services/merchantVerify.syncTrust() after
     Jennifer's decisions. level 'patente' = identity + Patente verified (fy = its fiscal year; shown 🟢 only
     while that fiscal year is current), 'id' = identity verified, no verified Patente (🟡 - NEVER "registered").
     Absent = no badge (not approved, or a store from before 4 Nov). */
  trust: { level: { type: String, enum: ['patente', 'id'] }, fy: Number },
  isFeatured: { type: Boolean, default: false },
  // Who sent this merchant to us (SPAP, FTPH/COTRASMOTHA, Facebook, a friend...).
  // Set once at sign-up from the ?ref= on the partner's own link.
  referralPartner: { type: String, trim: true, maxlength: 80 },
  /* 24 Oct 2026 (Jeffery, "OK DEMO LOCK"): while `drivers` is non-empty, this
     shop's deliveries are offered to, listed for and acceptable by ONLY these
     drivers (who must still be approved, online and located). Nobody else -
     if they are unavailable the order waits. Set and cleared from the
     ecosystem console; empty = normal dispatch. Meant for a filmed demo. */
  dispatchLock: {
    drivers: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    since: Date,
    by: String
  }
}, {
  timestamps: true
});

// Auto-generate slug
storeSchema.pre('save', function(next) {
  if (this.isNew || this.isModified('name')) {
    this.slug = this.name.toLowerCase()
      .replace(/[^a-z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .substring(0, 50) + '-' + Date.now().toString(36);
  }
  next();
});

storeSchema.index({ 'address.coordinates': '2dsphere' });
storeSchema.index({ category: 1, status: 1 });
storeSchema.index({ owner: 1 });

storeSchema.statics.SERVICE_CATS = ['beauty', 'health', 'services'];
storeSchema.statics.isServiceCategory = function (c) { return ['beauty', 'health', 'services'].indexOf(String(c || '')) >= 0; };
const _crypto = require('crypto');
storeSchema.methods.setBookingCode = function (raw) {
  this.bookingSalt = _crypto.randomBytes(16).toString('hex');
  this.bookingHash = _crypto.scryptSync(String(raw).toUpperCase(), this.bookingSalt, 32).toString('hex');
  this.bookingSetAt = new Date();
};
storeSchema.methods.checkBookingCode = function (raw) {
  if (!this.bookingSalt || !this.bookingHash || !raw) return false;
  const a = Buffer.from(_crypto.scryptSync(String(raw).trim().toUpperCase(), this.bookingSalt, 32).toString('hex'));
  const b = Buffer.from(this.bookingHash);
  return a.length === b.length && _crypto.timingSafeEqual(a, b);
};

module.exports = mongoose.model('Store', storeSchema);
