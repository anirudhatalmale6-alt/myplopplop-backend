const express = require('express');
const router = express.Router();
const User = require('../models/User');
const DriverProfile = require('../models/DriverProfile');
const Ride = require('../models/Ride');
const Order = require('../models/Order');
const Store = require('../models/Store');
const Transaction = require('../models/Transaction');

let Koutye, KoutyeReferral, ParenajSignup;
try { Koutye = require('../models/Koutye'); } catch(e) { Koutye = null; }
try { KoutyeReferral = require('../models/KoutyeReferral'); } catch(e) { KoutyeReferral = null; }
try { ParenajSignup = require('../models/ParenajSignup'); } catch(e) { ParenajSignup = null; }

const { requirePin, isCustom, setConsolePin } = require('../utils/consolePin');

router.use(requirePin);

/* Has he replaced the bootstrap code yet? The console nags until he has. */
router.get('/pin-state', async (req, res) => {
  try {
    res.json({ success: true, custom: await isCustom() });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* Set your own console code. requirePin above already proved the caller holds
   the code currently in force, so there is nothing more to check here. */
router.post('/change-pin', async (req, res) => {
  try {
    await setConsolePin(req.body && req.body.newPin);
    res.json({ success: true });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

/* The same number gets typed +50946859702, 509 4685 9702, 46859702... Match on
   the digits when the exact string misses, exactly as login does. */
async function findByPhone(phone, select) {
  let q = User.findOne({ phone });
  if (select) q = q.select(select);
  let user = await q;
  if (user) return user;
  const digits = String(phone).replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 20) return null;
  const loose = new RegExp('^[^0-9]*' + digits.split('').join('[^0-9]*') + '$');
  let q2 = User.findOne({ phone: loose });
  if (select) q2 = q2.select(select);
  user = await q2;
  if (user || digits.length !== 8) return user;
  /* 23 Oct 2026: the same 8-digit gap as login - "4685 9702" never found the
     account saved as +509 4685 9702, so a PIN reset or an admin grant typed
     the local way said "No account". +509 only, nothing else. */
  const loose509 = new RegExp('^[^0-9]*5[^0-9]*0[^0-9]*9[^0-9]*' + digits.split('').join('[^0-9]*') + '$');
  let q3 = User.findOne({ phone: loose509 });
  if (select) q3 = q3.select(select);
  return q3;
}

/* Reset a merchant's or driver's PIN for them. This replaces the old public
   "forgot PIN" page, which reset any account given only its phone number. */
router.post('/reset-user-pin', async (req, res) => {
  try {
    const phone = String((req.body && req.body.phone) || '').trim();
    const newPin = String((req.body && req.body.newPin) || '').trim();
    if (!phone) return res.status(400).json({ error: 'Phone number is required' });
    if (!/^[0-9]{4}$/.test(newPin)) return res.status(400).json({ error: 'PIN must be 4 digits' });
    const user = await findByPhone(phone, '+password');
    if (!user) return res.status(404).json({ error: 'No account with that phone number' });
    user.password = newPin;
    await user.save();
    res.json({ success: true, name: user.name, phone: user.phone, role: user.role });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* Admin is granted here, from the console, and nowhere else. The sign-up form
   used to hand it to anyone who asked for it in the request body; now the only
   way in is holding the console code, which is the same bar as resetting a PIN.
   Without this the admin screens (drivers, merchants, orders) have no way of
   ever getting their first admin. */
router.get('/admins', async (req, res) => {
  try {
    const admins = await User.find({ role: 'admin' }).select('name phone createdAt').lean();
    res.json({ success: true, count: admins.length, admins });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.post('/grant-admin', async (req, res) => {
  try {
    const phone = String((req.body && req.body.phone) || '').trim();
    if (!phone) return res.status(400).json({ error: 'Phone number is required' });
    const user = await findByPhone(phone, '+password');
    if (!user) return res.status(404).json({ error: 'No account with that phone number' });
    if (user.role === 'admin') {
      return res.json({ success: true, already: true, name: user.name, phone: user.phone });
    }
    user.previousRole = user.role;
    user.role = 'admin';
    await user.save();
    console.warn('Console granted admin to ' + user.phone + ' (' + user.name + ')');
    require('../services/activity').record(consoleActor(req), 'admin.grant', { targetType: 'User', targetId: user._id, targetLabel: user.phone,
      detail: { previousRole: user.previousRole } });
    res.json({ success: true, name: user.name, phone: user.phone, role: user.role });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* ═══ DEMO LOCK (24 Oct 2026, Jeffery: "OK DEMO LOCK") ═══════════════════════
   GET    /dispatch-lock            the shops currently locked
   POST   /dispatch-lock {store, phone}  reserve a shop's deliveries for ONE driver
   DELETE /dispatch-lock/:storeId   back to normal dispatch, at once
   Enforced in the dispatcher, in accept and in the "available" list. */
async function findStore(ref) {
  ref = String(ref || '').trim();
  if (!ref) return null;
  if (/^[0-9a-f]{24}$/i.test(ref)) return Store.findById(ref);
  const slug = ref.replace(/^.*[?&]slug=/, '').replace(/[&#].*$/, '').toLowerCase();
  return Store.findOne({ slug });
}
function lockView(s) {
  return { storeId: s._id, name: s.name, slug: s.slug, since: s.dispatchLock && s.dispatchLock.since,
           by: s.dispatchLock && s.dispatchLock.by,
           drivers: ((s.dispatchLock && s.dispatchLock.drivers) || []).map(function (u) { return { name: u.name, phone: u.phone }; }) };
}
/* the console has no user: logged as the console code, with the caller's address */
function consoleActor(req) { return { user: { name: 'Konsòl (kòd konsòl)', role: 'console' }, headers: req.headers, ip: req.ip }; }
router.get('/dispatch-lock', async (req, res) => {
  try {
    const list = await Store.find({ 'dispatchLock.drivers.0': { $exists: true } }).populate('dispatchLock.drivers', 'name phone');
    res.json({ success: true, locks: list.map(lockView) });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.post('/dispatch-lock', async (req, res) => {
  try {
    const store = await findStore(req.body && req.body.store);
    if (!store) return res.status(404).json({ error: 'No shop with that link or name' });
    const user = await findByPhone(String((req.body && req.body.phone) || '').trim());
    if (!user) return res.status(404).json({ error: 'No account with that phone number' });
    const dp = await DriverProfile.findOne({ user: user._id }).select('status services');
    if (!dp || (dp.services || []).indexOf('delivery') === -1) return res.status(400).json({ error: 'That account has no delivery-driver profile' });
    store.dispatchLock = { drivers: [user._id], since: new Date(), by: 'console' };
    await store.save();
    require('../services/activity').record(consoleActor(req), 'store.dispatch_lock', { targetType: 'Store', targetId: store._id, targetLabel: store.name,
      detail: { driver: user.phone, driverStatus: dp.status } });
    const s2 = await Store.findById(store._id).populate('dispatchLock.drivers', 'name phone');
    res.json({ success: true, lock: lockView(s2), driverStatus: dp.status });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.delete('/dispatch-lock/:storeId', async (req, res) => {
  try {
    const store = await Store.findById(req.params.storeId);
    if (!store) return res.status(404).json({ error: 'No such shop' });
    store.dispatchLock = { drivers: [], since: null, by: '' };
    await store.save();
    require('../services/activity').record(consoleActor(req), 'store.dispatch_unlock', { targetType: 'Store', targetId: store._id, targetLabel: store.name });
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/revoke-admin', async (req, res) => {
  try {
    const phone = String((req.body && req.body.phone) || '').trim();
    if (!phone) return res.status(400).json({ error: 'Phone number is required' });
    const user = await findByPhone(phone, '+password');
    if (!user) return res.status(404).json({ error: 'No account with that phone number' });
    if (user.role !== 'admin') {
      return res.status(400).json({ error: 'That account is not an admin' });
    }
    /* Never leave the platform with nobody who can approve a driver. */
    const others = await User.countDocuments({ role: 'admin', _id: { $ne: user._id } });
    if (others === 0) {
      return res.status(400).json({ error: 'That is the only admin left. Make someone else an admin first.' });
    }
    user.role = user.previousRole && user.previousRole !== 'admin' ? user.previousRole : 'customer';
    await user.save();
    console.warn('Console revoked admin from ' + user.phone);
    require('../services/activity').record(consoleActor(req), 'admin.revoke', { targetType: 'User', targetId: user._id, targetLabel: user.phone,
      detail: { restoredRole: user.role } });
    res.json({ success: true, name: user.name, phone: user.phone, role: user.role });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router.get('/dashboard', async (req, res) => {
  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const queries = [
      User.countDocuments(),
      User.countDocuments({ createdAt: { $gte: today } }),
      User.countDocuments({ role: 'customer' }),
      User.countDocuments({ role: 'driver' }),
      User.countDocuments({ role: 'merchant' }),
      DriverProfile.countDocuments(),
      DriverProfile.countDocuments({ status: 'approved' }),
      DriverProfile.countDocuments({ status: 'pending' }),
      Ride.countDocuments(),
      Ride.countDocuments({ status: { $in: ['requested', 'accepted', 'picking_up', 'in_progress'] } }),
      Ride.countDocuments({ status: 'delivered' }),
      Order.countDocuments(),
      Order.countDocuments({ status: { $in: ['pending', 'confirmed', 'preparing', 'ready'] } }),
      Order.countDocuments({ status: 'delivered' }),
      Order.countDocuments({ payoutStatus: 'held' }),
      Store.countDocuments(),
      Store.countDocuments({ status: 'active' }),
      Transaction.aggregate([
        { $match: { type: 'commission', status: 'completed' } },
        { $group: { _id: null, total: { $sum: '$amount' } } }
      ]),
      Order.aggregate([
        { $match: { paymentStatus: 'paid' } },
        { $group: { _id: null, total: { $sum: '$total' }, commission: { $sum: '$commission' } } }
      ])
    ];

    if (Koutye) {
      queries.push(Koutye.countDocuments());
      queries.push(Koutye.countDocuments({ status: 'active' }));
    }
    if (KoutyeReferral) {
      queries.push(KoutyeReferral.countDocuments());
    }

    const results = await Promise.all(queries);

    // Public Parenaj Biznis sign-ups (lead-capture) count toward the card too.
    const parenajCount = ParenajSignup ? await ParenajSignup.countDocuments() : 0;

    const commissionRev = results[17][0] || { total: 0 };
    const orderRev = results[18][0] || { total: 0, commission: 0 };

    const stats = {
      totalUsers: results[0],
      todayUsers: results[1],
      customers: results[2],
      drivers: results[3],
      merchants: results[4],
      totalDriverProfiles: results[5],
      approvedDrivers: results[6],
      pendingDrivers: results[7],
      totalRides: results[8],
      activeRides: results[9],
      completedRides: results[10],
      totalOrders: results[11],
      activeOrders: results[12],
      completedOrders: results[13],
      heldOrders: results[14],
      totalStores: results[15],
      activeStores: results[16],
      commissionRevenue: commissionRev.total,
      orderRevenue: orderRev.total,
      orderCommission: orderRev.commission,
      totalKoutye: (Koutye ? results[19] : 0) + parenajCount,
      activeKoutye: Koutye ? results[20] : 0,
      totalReferrals: KoutyeReferral ? results[21] : 0
    };

    const recent = [];

    const recentUsers = await User.find().sort({ createdAt: -1 }).limit(5).select('name phone role createdAt email').lean();
    recentUsers.forEach(u => recent.push({
      type: 'user', date: u.createdAt,
      label: u.name + ' (' + u.role + ')',
      detail: u.phone || u.email || '',
      phone: u.phone
    }));

    const recentOrders = await Order.find().sort({ createdAt: -1 }).limit(5).populate('store', 'name').lean();
    recentOrders.forEach(o => recent.push({
      type: 'order', date: o.createdAt,
      label: '#' + (o.orderNumber || o._id.toString().slice(-6)) + ' — ' + (o.store?.name || 'Unknown'),
      detail: o.total + ' HTG · ' + o.status,
      status: o.status
    }));

    // A new store is the one thing the activity feed never showed, so a merchant
    // could sign up and leave no trace on this screen.
    const recentStores = await Store.find().sort({ createdAt: -1 }).limit(5).populate('owner', 'name phone').lean();
    recentStores.forEach(s => recent.push({
      type: 'store', date: s.createdAt,
      label: s.name + ' — ' + (s.category || 'other'),
      detail: (s.owner?.name || '') + (s.referralPartner ? ' · ref: ' + s.referralPartner : ''),
      status: s.status,
      phone: s.phone || s.owner?.phone
    }));

    const recentRides = await Ride.find().sort({ createdAt: -1 }).limit(5).populate('customer', 'name phone').lean();
    recentRides.forEach(r => recent.push({
      type: 'ride', date: r.createdAt,
      label: (r.customer?.name || 'Unknown') + ' — ' + r.type,
      detail: (r.pickup?.address || '') + ' → ' + (r.dropoff?.address || ''),
      status: r.status,
      phone: r.customer?.phone
    }));

    recent.sort((a, b) => new Date(b.date) - new Date(a.date));

    res.json({ success: true, stats, recent: recent.slice(0, 15) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/users', async (req, res) => {
  try {
    const { role, search, page = 1 } = req.query;
    const limit = 20;
    const filter = {};
    if (role) filter.role = role;
    if (search) {
      filter.$or = [
        { name: { $regex: search, $options: 'i' } },
        { phone: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } }
      ];
    }
    const total = await User.countDocuments(filter);
    const users = await User.find(filter).select('-password').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean();
    res.json({ success: true, users, page: +page, pages: Math.ceil(total / limit), total });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/drivers', async (req, res) => {
  try {
    const { status, search, page = 1 } = req.query;
    const limit = 20;
    const filter = {};
    if (status) filter.status = status;
    if (search) {
      filter.$or = [
        { vehiclePlate: { $regex: search, $options: 'i' } },
        { vehicleModel: { $regex: search, $options: 'i' } }
      ];
    }
    const total = await DriverProfile.countDocuments(filter);
    const drivers = await DriverProfile.find(filter).populate('user', 'name phone email').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean();
    res.json({ success: true, drivers, page: +page, pages: Math.ceil(total / limit), total });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/rides', async (req, res) => {
  try {
    const { status, search, page = 1 } = req.query;
    const limit = 20;
    const filter = {};
    if (status) filter.status = status;
    if (search) {
      filter.$or = [
        { 'pickup.address': { $regex: search, $options: 'i' } },
        { 'dropoff.address': { $regex: search, $options: 'i' } }
      ];
    }
    const total = await Ride.countDocuments(filter);
    const rides = await Ride.find(filter).populate('customer', 'name phone').populate('driver', 'name phone').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean();
    res.json({ success: true, rides, page: +page, pages: Math.ceil(total / limit), total });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/orders', async (req, res) => {
  try {
    const { status, search, page = 1 } = req.query;
    const limit = 20;
    const filter = {};
    if (status) filter.status = status;
    if (search) {
      filter.$or = [
        { orderNumber: { $regex: search, $options: 'i' } },
        { 'recipient.name': { $regex: search, $options: 'i' } },
        { 'recipient.phone': { $regex: search, $options: 'i' } }
      ];
    }
    const total = await Order.countDocuments(filter);
    const orders = await Order.find(filter).populate('customer', 'name phone').populate('store', 'name').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean();
    res.json({ success: true, orders, page: +page, pages: Math.ceil(total / limit), total });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/stores', async (req, res) => {
  try {
    const { status, search, page = 1 } = req.query;
    const limit = 20;
    const filter = {};
    if (status) filter.status = status;
    if (search) {
      filter.$or = [
        { name: { $regex: search, $options: 'i' } },
        { 'address.city': { $regex: search, $options: 'i' } }
      ];
    }
    const total = await Store.countDocuments(filter);
    const stores = await Store.find(filter).populate('owner', 'name phone').sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean();
    res.json({ success: true, stores, page: +page, pages: Math.ceil(total / limit), total });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Verify / approve / suspend a store from the admin panel
router.patch('/stores/:id', async (req, res) => {
  try {
    const store = await Store.findById(req.params.id).select('+verification');
    if (!store) return res.status(404).json({ error: 'Store not found' });

    const { action, isVerified, status } = req.body;
    /* 4 Nov 2026: a store registered by an Ajan becomes active/verified ONLY through Jennifer's review */
    if (require('../services/merchantVerify').waiting(store) && (action === 'verify' || action === 'activate' || status === 'active' || isVerified === true)) {
      return res.status(409).json({ error: 'needs_verification', message: 'This store waits for verification: approve it in the merchant console (machann-admin).' });
    }

    if (action === 'verify') { store.isVerified = true; store.status = 'active'; }
    else if (action === 'unverify') { store.isVerified = false; }
    else if (action === 'suspend') { store.status = 'suspended'; }
    else if (action === 'activate') { store.status = 'active'; }
    else {
      if (typeof isVerified === 'boolean') store.isVerified = isVerified;
      if (status) store.status = status;
    }

    await store.save();
    res.json({ success: true, store: { _id: store._id, name: store.name, isVerified: store.isVerified, status: store.status } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ═══ 2 Dec 2026 (Jeffery): Jennifer activates and manages DESIGNER BOUTIQUES from the console, no developer.
   Same cleaning as the merchant's own editor (utils/designer.js). Console code required (router.use above). ═══ */
const Product = require('../models/Product');
const designerProfile = require('../utils/designer');
router.get('/designer/stores', async (req, res) => {
  try {
    const q = String(req.query.search || '').trim().slice(0, 60);
    const filter = q ? { $or: [{ name: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } }, { slug: { $regex: q.replace(/[^a-z0-9-]/gi, ''), $options: 'i' } }] } : { 'designer.enabled': true };
    const rows = await Store.find(filter).select('name slug status category logo designer.enabled designer.name owner').populate('owner', 'name phone').sort({ 'designer.enabled': -1, createdAt: -1 }).limit(30).lean();
    res.json({ success: true, stores: rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
router.get('/designer/stores/:id', async (req, res) => {
  try {
    const store = await Store.findById(req.params.id).select('name slug status category phone logo coverImage designer').lean();
    if (!store) return res.status(404).json({ error: 'Store not found' });
    const products = await Product.find({ store: store._id }).select('name price badge collection images isActive inStock').sort({ createdAt: -1 }).limit(300).lean();
    res.json({ success: true, store, products: products.map(p => ({ _id: p._id, name: p.name, price: p.price, badge: p.badge || '', collection: p.collection || '',
      image: (p.images || [])[0] || '', photos: (p.images || []).length, isActive: p.isActive !== false, inStock: p.inStock !== false })) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
router.put('/designer/stores/:id', async (req, res) => {
  try {
    const store = await Store.findById(req.params.id);
    if (!store) return res.status(404).json({ error: 'Store not found' });
    if (req.body.designer !== undefined) store.designer = designerProfile.clean(req.body.designer, store.designer && store.designer.toObject ? store.designer.toObject() : store.designer);
    if (req.body.coverImage !== undefined) store.coverImage = designerProfile.img(req.body.coverImage);
    await store.save();
    console.log('[CONSOLE] designer boutique saved for ' + store.slug + ' enabled=' + !!(store.designer && store.designer.enabled));
    res.json({ success: true, designer: store.designer, coverImage: store.coverImage || '' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
router.put('/designer/products/:id', async (req, res) => {
  try {
    const p = await Product.findById(req.params.id);
    if (!p) return res.status(404).json({ error: 'Product not found' });
    if (req.body.badge !== undefined) p.badge = designerProfile.badge(req.body.badge);
    if (req.body.collection !== undefined) p.collection = designerProfile.str(req.body.collection, 60);
    await p.save();
    res.json({ success: true, product: { _id: p._id, badge: p.badge, collection: p.collection } });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.get('/koutye', async (req, res) => {
  try {
    const { status, search, page = 1 } = req.query;
    const limit = 20;

    // Full Koutye ambassadors (if any)
    let koutyeRows = [];
    if (Koutye) {
      const filter = {};
      if (status) filter.status = status;
      if (search) {
        filter.$or = [
          { koutyeCode: { $regex: search, $options: 'i' } },
          { whatsapp: { $regex: search, $options: 'i' } }
        ];
      }
      koutyeRows = await Koutye.find(filter).populate('user', 'name phone').sort({ createdAt: -1 }).lean();
    }

    // Public Parenaj Biznis sign-ups (lead-capture) shaped to match the table.
    let parenajRows = [];
    if (ParenajSignup) {
      const pfilter = {};
      if (status) pfilter.status = status;
      if (search) {
        pfilter.$or = [
          { koutyeCode: { $regex: search, $options: 'i' } },
          { phone: { $regex: search, $options: 'i' } },
          { name: { $regex: search, $options: 'i' } }
        ];
      }
      const signups = await ParenajSignup.find(pfilter).sort({ createdAt: -1 }).lean();
      parenajRows = signups.map(s => ({
        createdAt: s.createdAt,
        user: { name: s.name, phone: s.phone },
        koutyeCode: s.koutyeCode,
        whatsapp: s.phone,
        tier: 'nouvo',
        stats: { totalReferrals: 0, totalEarnings: 0 },
        status: s.status,
        isSignup: true
      }));
    }

    const all = koutyeRows.concat(parenajRows).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const total = all.length;
    const koutye = all.slice((page - 1) * limit, page * limit);
    res.json({ success: true, koutye, page: +page, pages: Math.ceil(total / limit) || 1, total });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ---------------------------------------------------------------------------
   Agent sign-ups: the missing link.

   The agent engine has been complete since April — referral tracking, a
   commission ledger, wallets, payouts, the lot — and on 5 September it was
   wired into customer, merchant and driver registration and into order and
   ride payments. What was never built is the step in between.

   The public form at koutye.html writes a ParenajSignup: a name, a phone and a
   referral code, in a waiting list. attachReferral() looks a code up in the
   Koutye collection. Nothing ever turned one into the other, so every code a
   real agent handed out came back "unknown_code" and quietly did nothing. That
   is why 19 people signed up, handed out links, and not one gourde was ever
   recorded against any of them.

   ⛔ The code MUST be carried across unchanged. Those codes are already on
   flyers and in WhatsApp messages; minting a new one would break every link
   an agent has already sent.
   --------------------------------------------------------------------------- */
/* No bcrypt here on purpose: the User model hashes the PIN in its own pre-save
   hook, so hashing it here would hash it twice and nobody could ever log in. */
const crypto = require('crypto');

/* GET /api/admin-pin/agent-signups — who is waiting. */
router.get('/agent-signups', async (req, res) => {
  try {
    if (!ParenajSignup) return res.json({ success: true, signups: [], approved: 0 });
    const status = req.query.status || 'pending';
    const signups = await ParenajSignup.find(status === 'all' ? {} : { status })
      .sort({ createdAt: -1 }).limit(500).lean();
    const approved = Koutye ? await Koutye.countDocuments() : 0;
    res.json({ success: true, count: signups.length, approved, signups });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ═══ ATTACHING SOMEBODY WHO ALREADY SIGNED UP ═══════════════════════════
 *
 * Jeffery, 2 Oct: "Can you please add these people under jennifer!" Five people
 * Jennifer brought in registered WITHOUT her link, and Dukens has the same
 * problem. Until now the connection could only ever be made at the moment of
 * registration, by `?ref=CODE` in the URL — so anybody who signed up first
 * belonged to nobody, for ever.
 *
 * 🔑 This does NOT re-implement referral rules. It finds the person and hands
 * them to the SAME attachReferral() the sign-up path uses, so every protection
 * already written stays in force: an unknown code is refused, an inactive agent
 * is refused, self-referral is refused, and FIRST AGENT WINS — if somebody else
 * already claimed this person, this says so instead of quietly stealing them.
 *
 * ⚠️ The 12-month commission window starts TODAY, not on the day they
 * registered. That is the honest reading: the agent is credited from the moment
 * the link is actually made. The response says so, so nobody is surprised.
 */

/* GET /api/admin-pin/referrals/find?q=... — look someone up to attach.
   Searches name, phone and email so he can paste whatever he has. */
router.get('/referrals/find', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (q.length < 3) return res.json({ people: [] });
    const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const people = await User.find({ $or: [{ name: rx }, { phone: rx }, { email: rx }] })
      .select('name phone email createdAt').limit(25).lean();

    /* Say who already belongs to an agent, so he does not try and get refused. */
    const out = [];
    for (const u of people) {
      let claimedBy = null;
      if (KoutyeReferral) {
        const r = await KoutyeReferral.findOne({ 'referredEntity.userId': u._id })
          .select('koutyeCode platform startDate').lean();
        if (r) claimedBy = { code: r.koutyeCode, platform: r.platform, since: r.startDate };
      }
      out.push({ id: u._id, name: u.name, phone: u.phone, email: u.email,
                 joined: u.createdAt, claimedBy: claimedBy });
    }
    res.json({ people: out });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* POST /api/admin-pin/referrals/attach
   body: { code, userIds: [...], platform }  — attach one or many at once. */
router.post('/referrals/attach', async (req, res) => {
  try {
    const referral = require('../services/referral');
    const code = String((req.body && req.body.code) || '').trim();
    const platform = String((req.body && req.body.platform) || 'myplopplop').trim();
    let ids = (req.body && req.body.userIds) || [];
    if (!Array.isArray(ids)) ids = [ids];
    if (!code) return res.status(400).json({ error: 'an agent code is required' });
    if (!ids.length) return res.status(400).json({ error: 'pick at least one person' });

    const results = [];
    for (const id of ids) {
      const u = await User.findById(id).select('name phone email').lean();
      if (!u) { results.push({ id: id, ok: false, reason: 'no such person' }); continue; }
      /* 16 Nov 2026: a shop OWNER attached here is a merchant (the report said "customer"), and the shop shows its Ajan */
      const Store = require('../models/Store');
      const shop = platform === 'myplopplop' ? await Store.findOne({ owner: u._id }).select('name verification.agentCode').lean() : null;
      const r = await referral.attachReferral({
        code: code, platform: platform, user: u._id,
        name: shop ? shop.name : u.name, phone: u.phone, email: u.email,
        entityType: shop ? 'merchant' : 'customer',
        /* so the ledger shows HOW this one was created */
        source: 'attached by admin on ' + new Date().toISOString().slice(0, 10)
      });
      if (r.attached && shop) {
        await Store.updateMany({ owner: u._id, $or: [{ 'verification.agentCode': { $exists: false } }, { 'verification.agentCode': '' }] },
          { $set: { 'verification.agentCode': r.referral.koutyeCode } });
      }
      results.push({
        id: id, name: u.name, phone: u.phone,
        ok: !!r.attached, reason: r.reason,
        claimedBy: r.referral && r.referral.koutyeCode
      });
    }
    const done = results.filter(function (x) { return x.ok; }).length;
    res.json({
      attached: done, of: results.length, results: results,
      note: 'the 12-month commission window starts today, not on the day they registered'
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* POST /api/admin-pin/agent-signups/:id/approve — make them a real agent.
 *
 * Idempotent on purpose: he is doing this on a phone, and a second tap on a
 * slow connection must not create a second account or a second code. */
router.post('/agent-signups/:id/approve', async (req, res) => {
  try {
    if (!ParenajSignup || !Koutye) {
      return res.status(500).json({ error: 'agent models are not loaded' });
    }
    const signup = await ParenajSignup.findById(req.params.id);
    if (!signup) return res.status(404).json({ error: 'no such sign-up' });

    /* Already done? Say so and stop — do not build a second one. */
    const existingByCode = await Koutye.findOne({ koutyeCode: signup.koutyeCode });
    if (existingByCode) {
      if (signup.status !== 'approved') {
        signup.status = 'approved';
        await signup.save();
      }
      return res.json({ success: true, alreadyApproved: true, koutyeCode: signup.koutyeCode });
    }

    /* An agent needs a login, because every agent screen is behind one. Build
     * it from the phone number they already gave us so no agent ever has to
     * invent or remember anything. If a user with that phone already exists,
     * that person becomes the agent rather than getting a duplicate account. */
    let user = await User.findOne({ phone: signup.phone });
    if (!user) {
      const digits = String(signup.phone).replace(/\D/g, '');
      if (digits) {
        user = await User.findOne({
          phone: new RegExp('^[^0-9]*' + digits.split('').join('[^0-9]*') + '$')
        });
      }
    }
    let tempPin = null;
    if (!user) {
      /* A random PIN, never a predictable one. It is returned ONCE, in this
       * response, so he can pass it on; it is not stored anywhere in the clear
       * and cannot be read back afterwards. */
      tempPin = String(crypto.randomInt(1000, 10000));
      user = await User.create({
        name: signup.name,
        phone: signup.phone,
        password: tempPin,
        role: 'customer',
        language: 'ht'
      });
    }

    const koutye = await Koutye.create({
      user: user._id,
      koutyeCode: signup.koutyeCode,   // ⛔ unchanged - it is already on flyers
      status: 'active',
      whatsapp: signup.phone,
      payoutMethod: 'moncash',
      payoutDetails: { phone: signup.phone }
    });

    signup.status = 'approved';
    await signup.save();

    res.json({
      success: true,
      koutyeCode: koutye.koutyeCode,
      name: signup.name,
      phone: signup.phone,
      tempPin,                          // null when the person already had an account
      referralLink: 'https://haitibiznis.com/koutye.html?ref=' + koutye.koutyeCode
    });
  } catch (err) {
    /* A duplicate key here means two taps raced. That is a success, not a
     * failure — the agent exists. */
    if (err && err.code === 11000) {
      return res.json({ success: true, alreadyApproved: true });
    }
    res.status(500).json({ error: err.message });
  }
});

/* POST /api/admin-pin/agent-signups/approve-all — the 19 who are already
 * waiting, in one go. Reports each one rather than a single number, because
 * "17 of 19 worked" is the answer he needs, not "done". */
router.post('/agent-signups/approve-all', async (req, res) => {
  try {
    if (!ParenajSignup || !Koutye) {
      return res.status(500).json({ error: 'agent models are not loaded' });
    }
    const pending = await ParenajSignup.find({ status: 'pending' }).sort({ createdAt: 1 }).lean();
    const done = [], failed = [];
    for (const s of pending) {
      try {
        const existing = await Koutye.findOne({ koutyeCode: s.koutyeCode });
        if (existing) {
          await ParenajSignup.updateOne({ _id: s._id }, { $set: { status: 'approved' } });
          done.push({ code: s.koutyeCode, already: true });
          continue;
        }
        let user = await User.findOne({ phone: s.phone });
        let tempPin = null;
        if (!user) {
          tempPin = String(crypto.randomInt(1000, 10000));
          user = await User.create({
            name: s.name, phone: s.phone, password: tempPin,
            role: 'customer', language: 'ht'
          });
        }
        await Koutye.create({
          user: user._id, koutyeCode: s.koutyeCode, status: 'active',
          whatsapp: s.phone, payoutMethod: 'moncash', payoutDetails: { phone: s.phone }
        });
        await ParenajSignup.updateOne({ _id: s._id }, { $set: { status: 'approved' } });
        done.push({ code: s.koutyeCode, name: s.name, tempPin });
      } catch (e) {
        failed.push({ code: s.koutyeCode, name: s.name, why: e.message });
      }
    }
    /* `failed` was listed twice here — once as a count and once as the array,
       and the array silently won. A caller checking `failed === 0` was
       comparing against []. One name, one meaning. */
    res.json({ success: true, approved: done.length, failedCount: failed.length, done, failed });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ---------------------------------------------------------------------------
   Commissions: the last gate before an agent can be paid.

   A commission is created automatically the moment a referred shop's order is
   confirmed paid, but it lands as `pending`, and the wallet only counts
   `validated`/`approved` towards what an agent may withdraw. So without a way
   to approve one, every agent's balance would climb and none of it would ever
   become withdrawable — the chain would stop one step short, which is exactly
   the kind of dead end he is tired of.

   The approve/reject routes already existed but were behind a JWT admin login,
   which he does not have and cannot get on a phone. These are the same two
   actions behind the console code he already uses.
   --------------------------------------------------------------------------- */
let KoutyeCommission;
try { KoutyeCommission = require('../models/KoutyeCommission'); } catch (e) { KoutyeCommission = null; }

/* GET /api/admin-pin/commissions?status=pending */
router.get('/commissions', async (req, res) => {
  try {
    if (!KoutyeCommission) return res.json({ success: true, commissions: [] });
    const status = req.query.status || 'pending';
    const rows = await KoutyeCommission.find(status === 'all' ? {} : { status })
      .populate({ path: 'koutye', select: 'koutyeCode user',
                  populate: { path: 'user', select: 'name phone' } })
      .sort({ createdAt: -1 }).limit(300).lean();
    const totals = {};
    for (const r of rows) totals[r.status] = (totals[r.status] || 0) + (r.amount || 0);
    res.json({ success: true, count: rows.length, totals, commissions: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* POST /api/admin-pin/commissions/:id/approve — makes it withdrawable.
   POST /api/admin-pin/commissions/:id/reject  — takes it back off the agent. */
router.post('/commissions/:id/:action(approve|reject)', async (req, res) => {
  try {
    if (!KoutyeCommission || !Koutye) return res.status(500).json({ error: 'models not loaded' });
    const c = await KoutyeCommission.findById(req.params.id);
    if (!c) return res.status(404).json({ error: 'no such commission' });
    if (c.status !== 'pending') {
      /* Idempotent: a second tap on a slow phone is not an error. */
      return res.json({ success: true, already: c.status, id: c._id });
    }
    const approving = req.params.action === 'approve';
    /* 🛑 16 Oct 2026: a 48HoursReady package commission was written BEFORE any
       payment (and on a price the buyer typed). Approve one only if its
       payment is recorded as completed. */
    if (approving && c.serviceType === 'package') {
      const Transaction = require('../models/Transaction');
      const paid = c.transactionId && await Transaction.findOne({ reference: c.transactionId, status: 'completed' });
      if (!paid) return res.status(409).json({ error: 'No completed payment for this package - do not approve.' });
    }
    /* one decision, once: a second tap or a second admin cannot change it */
    const won = await KoutyeCommission.findOneAndUpdate({ _id: c._id, status: 'pending' },
      { $set: approving ? { status: 'approved', approvedAt: new Date() } : { status: 'rejected' } }, { new: true });
    if (!won) return res.json({ success: true, already: 'decided', id: c._id });
    c.status = won.status;

    /* Keep the agent's own running totals honest. pendingEarnings drops either
       way; on a rejection the money leaves totalEarnings as well, or the agent
       would keep seeing money that was taken back. */
    const k = await Koutye.findById(c.koutye);
    if (k && k.stats) {
      k.stats.pendingEarnings = Math.max(0, (k.stats.pendingEarnings || 0) - (c.amount || 0));
      if (!approving) {
        k.stats.totalEarnings = Math.max(0, (k.stats.totalEarnings || 0) - (c.amount || 0));
      }
      await k.save();
    }
    res.json({ success: true, status: c.status, amount: c.amount, id: c._id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ═══ AJAN CODES FOR THE BADGE CONSOLE + PILOT RESULTS (22 Oct 2026) ════════
 *
 * Jeffery: "The certification number (LMA-2026-XXXXXX) and personal referral
 * code are two different things. We must not confuse them." The badge lives on
 * haitibiznis-api; the code that EARNS lives here, in Koutye. Until now Jennifer
 * could only type a code and hope: nothing found an Ajan's code from his phone,
 * nothing could make one without sending him to koutye.html and back, and
 * nothing said whether the code she typed was even HIS.
 *
 *   GET  /api/admin-pin/ajan-code?phone=…&code=…   look up, never writes
 *   POST /api/admin-pin/ajan-code {name, phone, customCode?}
 *        find-or-create: ONE phone = ONE code. A second tap returns the same one.
 *   POST /api/admin-pin/ajan-performance {agents:[{code, from}]}
 *        the pilot's results, counted from each Ajan's activation date.
 *   The same three are mounted at /api/internal/* (server.js) for
 *   haitibiznis-api, behind the shared INTERNAL_SERVICE_KEY.
 *
 * ⛔ Only a code in Koutye earns anything (services/referral.js looks nowhere
 * else). A koutye.html sign-up that nobody approved is NOT a working code yet -
 * reported as `pendingSignup`, and creating approves THAT one rather than
 * inventing a second code for the same person.
 * ═══════════════════════════════════════════════════════════════════════════ */
const { phoneKey: refPhoneKey } = require('../services/referral');

/* "+509 4685-9702" and "46859702" are the same subscriber: match the last
   eight digits wherever the separators fall. */
function tailRe(key) {
  return new RegExp(key.split('').join('[^0-9]*') + '[^0-9]*$');
}

function koutyePhoneKeys(k) {
  return [k.user && k.user.phone, k.whatsapp, k.payoutDetails && k.payoutDetails.phone]
    .map(refPhoneKey).filter(Boolean);
}

function codeView(k, key) {
  const keys = koutyePhoneKeys(k);
  return {
    code: k.koutyeCode,
    name: (k.user && k.user.name) || '',
    phone: (k.user && k.user.phone) || k.whatsapp || '',
    status: k.status,
    organization: k.organization || '',
    phoneMatch: key ? keys.indexOf(key) >= 0 : null
  };
}

async function koutyeByPhone(key) {
  if (!Koutye || !key || key.length < 8) return null;
  const re = tailRe(key);
  const users = await User.find({ phone: re }).select('_id').limit(10).lean();
  let k = null;
  if (users.length) {
    k = await Koutye.findOne({ user: { $in: users.map((u) => u._id) } }).populate('user', 'name phone').lean();
  }
  if (!k) {
    k = await Koutye.findOne({ $or: [{ whatsapp: re }, { 'payoutDetails.phone': re }] })
      .populate('user', 'name phone').lean();
  }
  return k;
}

async function koutyeByCode(code) {
  const esc = String(code || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!Koutye || !esc) return null;
  return Koutye.findOne({ koutyeCode: new RegExp('^' + esc + '$', 'i') }).populate('user', 'name phone').lean();
}

async function pendingSignupByPhone(key) {
  if (!ParenajSignup || !key || key.length < 8) return null;
  return ParenajSignup.findOne({ phone: tailRe(key), status: 'pending' }).lean();
}

async function ajanLookup(req, res) {
  try {
    const key = refPhoneKey(req.query.phone);
    const out = { byPhone: null, pendingSignup: null, byCode: null };
    const kp = await koutyeByPhone(key);
    if (kp) out.byPhone = codeView(kp, key);
    else {
      const s = await pendingSignupByPhone(key);
      if (s) out.pendingSignup = { code: s.koutyeCode, name: s.name, phone: s.phone };
    }
    if (req.query.code) {
      const kc = await koutyeByCode(req.query.code);
      if (kc) out.byCode = codeView(kc, key);
    }
    res.json(out);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

function newKoutyeCode(name) {
  const clean = String(name || 'AJAN').replace(/[^a-zA-Z]/g, '').substring(0, 3).toUpperCase() || 'AJN';
  return 'KB-' + clean + crypto.randomBytes(4).toString('hex').slice(0, 5).toUpperCase();
}

async function codeTaken(code) {
  const esc = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('^' + esc + '$', 'i');
  return !!((Koutye && (await Koutye.exists({ koutyeCode: re }) || await Koutye.exists({ retiredCodes: re }))) ||
            (ParenajSignup && await ParenajSignup.exists({ koutyeCode: re })));
}

async function ajanCreate(req, res) {
  try {
    if (!Koutye) return res.status(500).json({ error: 'agent models are not loaded' });
    const b = req.body || {};
    const name = String(b.name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
    const phone = String(b.phone || '').trim().slice(0, 32);
    const key = refPhoneKey(phone);
    if (!name) return res.status(400).json({ error: 'name_required' });
    if (!key || key.length < 8) return res.status(400).json({ error: 'phone_required' });

    /* Already an Ajan? That code, never a second one. */
    const had = await koutyeByPhone(key);
    if (had) return res.json({ success: true, existing: true, agent: codeView(had, key) });

    /* Signed up on koutye.html but never approved: approve THAT code - it may
       already be on a flyer or in a WhatsApp message. */
    const signup = await pendingSignupByPhone(key);
    let code = signup ? signup.koutyeCode : '';
    if (!code) {
      const custom = String(b.customCode || '').trim().toUpperCase().replace(/\s+/g, '-');
      if (custom) {
        if (!/^[A-Z0-9][A-Z0-9-]{2,19}$/.test(custom)) return res.status(400).json({ error: 'bad_code' });
        /* An LMA number is the BADGE, not a referral code. */
        if (/^LMA-?\d{4}/.test(custom)) return res.status(400).json({ error: 'code_is_badge_number' });
        if (await codeTaken(custom)) return res.status(409).json({ error: 'code_taken' });
        code = custom;
      } else {
        for (let i = 0; i < 10 && !code; i++) {
          const c = newKoutyeCode(name);
          if (!(await codeTaken(c))) code = c;
        }
        if (!code) return res.status(500).json({ error: 'no_code' });
      }
    }

    /* Every Ajan screen sits behind a login, so the Ajan needs an account. The
       person who already has one (same phone) BECOMES the Ajan - no duplicate.
       A new account gets a random PIN, returned ONCE, never stored in clear. */
    let user = await findByPhone(phone);
    if (!user) {
      const users = await User.find({ phone: tailRe(key) }).limit(2);
      if (users.length === 1) user = users[0];
    }
    let tempPin = null;
    if (!user) {
      tempPin = String(crypto.randomInt(1000, 10000));
      user = await User.create({ name, phone, password: tempPin, role: 'customer', language: 'ht' });
    }

    let k;
    try {
      k = await Koutye.create({
        user: user._id, koutyeCode: code, status: 'active',
        whatsapp: phone, payoutMethod: 'moncash', payoutDetails: { phone }
      });
    } catch (e) {
      /* Two taps raced: the other one made it. Report that one. */
      if (e && e.code === 11000) {
        const again = await koutyeByPhone(key);
        if (again) return res.json({ success: true, existing: true, agent: codeView(again, key) });
      }
      throw e;
    }
    if (signup) await ParenajSignup.updateOne({ _id: signup._id }, { $set: { status: 'approved' } });

    const made = await Koutye.findById(k._id).populate('user', 'name phone').lean();
    res.json({ success: true, created: true, fromSignup: !!signup, tempPin, agent: codeView(made, key) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

/* Digital products and services: what an Ajan sells rather than recruits. */
const DIGITAL_PLATFORMS = ['48hoursready', 'utility', 'tikelakay'];
const NOT_EARNED = ['rejected', 'reversed', 'expired'];

async function ajanPerformance(req, res) {
  try {
    if (!Koutye || !KoutyeReferral) return res.json({ success: true, results: [] });
    const asked = Array.isArray(req.body && req.body.agents) ? req.body.agents.slice(0, 200) : [];
    const results = [];
    for (const a of asked) {
      const code = String((a && a.code) || '').trim();
      const from = a && a.from ? new Date(a.from) : new Date(0);
      const row = { code, from: isNaN(from) ? null : from, found: false,
        drivers: 0, businesses: 0, customers: 0, professionals: 0, referrals: 0,
        digitalCount: 0, digitalSales: 0, salesCount: 0, sales: 0, commissions: 0, byPlatform: {} };
      const k = code ? await koutyeByCode(code) : null;
      if (k && !isNaN(from)) {
        row.found = true;
        row.code = k.koutyeCode;
        row.name = (k.user && k.user.name) || '';
        row.organization = k.organization || '';
        const refs = await KoutyeReferral.find({ koutye: k._id, createdAt: { $gte: from }, status: { $ne: 'cancelled' } })
          .select('platform referredEntity.type').lean();
        refs.forEach((r) => {
          const t = r.referredEntity && r.referredEntity.type;
          if (t === 'driver') row.drivers++;
          else if (t === 'business' || t === 'merchant') row.businesses++;
          else if (t === 'customer') row.customers++;
          else if (t === 'professional') row.professionals++;
          row.referrals++;
          const p = row.byPlatform[r.platform] || (row.byPlatform[r.platform] = { referrals: 0, sales: 0, salesCount: 0, commissions: 0 });
          p.referrals++;
        });
        if (KoutyeCommission) {
          const coms = await KoutyeCommission.find({ koutye: k._id, createdAt: { $gte: from }, status: { $nin: NOT_EARNED } })
            .select('platform sourceAmount amount').lean();
          coms.forEach((c) => {
            const amt = Number(c.sourceAmount) || 0;
            const com = Number(c.amount) || 0;
            row.salesCount++; row.sales += amt; row.commissions += com;
            if (DIGITAL_PLATFORMS.indexOf(c.platform) >= 0) { row.digitalCount++; row.digitalSales += amt; }
            const p = row.byPlatform[c.platform] || (row.byPlatform[c.platform] = { referrals: 0, sales: 0, salesCount: 0, commissions: 0 });
            p.salesCount++; p.sales += amt; p.commissions += com;
          });
          row.sales = Math.round(row.sales * 100) / 100;
          row.digitalSales = Math.round(row.digitalSales * 100) / 100;
          row.commissions = Math.round(row.commissions * 100) / 100;
        }
      }
      results.push(row);
    }
    res.json({ success: true, results });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

/* POST /ajan-code/rename {phone, from, to} - 4 Nov 2026 (Jennifer: "Mwen bezwen gen menm code lan JC-JENN7").
   Her console-made code KB-… replaced by the code of HER OWN koutye.html sign-up, on the SAME Koutye account.
   Only when: this phone's Ajan code is `from`; `from` has earned nothing yet (no referral, no commission);
   `to` is that pending sign-up's code and the sign-up is hers (same phone or same name); `to` is nobody's
   active code. The sign-up is then marked approved. Never touches anyone else's code. */
function normName(n) { return String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]+/g, ' ').trim(); }
async function ajanRename(req, res) {
  try {
    if (!Koutye || !ParenajSignup) return res.status(500).json({ error: 'agent models are not loaded' });
    const b = req.body || {}, key = refPhoneKey(b.phone);
    const from = String(b.from || '').trim().toUpperCase(), to = String(b.to || '').trim().toUpperCase();
    if (!key || key.length < 8 || !from || !/^[A-Z0-9][A-Z0-9-]{2,19}$/.test(to)) return res.status(400).json({ error: 'bad_request' });
    const k = await koutyeByPhone(key);
    if (!k || String(k.koutyeCode).toUpperCase() !== from) return res.status(409).json({ error: 'from_not_this_phone' });
    const esc = to.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), re = new RegExp('^' + esc + '$', 'i');
    if (await Koutye.exists({ $or: [{ koutyeCode: re }, { retiredCodes: re }], _id: { $ne: k._id } })) return res.status(409).json({ error: 'code_taken' });
    const signup = await ParenajSignup.findOne({ koutyeCode: re });
    /* 4 Nov 2026: koutye.html used to SHOW a code it made up when the server did not answer (JC-JENN7 exists
       nowhere). A code that nobody holds - no Ajan, no retired code, no sign-up - may simply become this Ajan's. */
    if (signup) {
      const sameSub = refPhoneKey(signup.phone) === key, sameName = normName(signup.name) && normName(signup.name) === normName(k.user && k.user.name);
      if (!sameSub && !sameName) return res.status(409).json({ error: 'signup_not_hers' });
    }
    const refs = KoutyeReferral ? await KoutyeReferral.countDocuments({ koutye: k._id }) : 0;
    const coms = KoutyeCommission ? await KoutyeCommission.countDocuments({ koutye: k._id }) : 0;
    if (refs || coms) return res.status(409).json({ error: 'old_code_already_used', referrals: refs, commissions: coms });
    /* the old code is RETIRED (kept on this account, never issued again, earns nothing new) */
    await Koutye.updateOne({ _id: k._id }, { $set: { koutyeCode: to }, $addToSet: { retiredCodes: from },
      $push: { codeHistory: { from, to, at: new Date(), by: String(b.by || 'console').slice(0, 60) } } });
    if (signup && signup.status !== 'approved') { signup.status = 'approved'; await signup.save(); }
    try { require('../services/activity').record(consoleActor(req), 'koutye.code_rename',
      { targetType: 'Koutye', targetId: k._id, targetLabel: from + ' -> ' + to }); } catch (e) {}
    console.log('[AJAN CODE] ' + from + ' renamed to ' + to + ' (own sign-up, same account)');
    const k2 = await koutyeByPhone(key);
    res.json({ success: true, agent: codeView(k2, key) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

/* POST /ajan-code/new-pin {phone, code, by} - 4 Nov 2026 (Jennifer: "Banm posibilite poum jwenn pin tout agent ki aprouve yo").
   A PIN is only ever stored hashed, so it cannot be read back: the console makes a NEW random one instead,
   returned ONCE. Only for the account behind THIS Ajan code, only when the badge phone is that account's
   phone, and only for a plain customer account the console made - never a merchant, driver or admin
   (they have their own password, and the console must not be a way into a shop or an admin). */
async function ajanNewPin(req, res) {
  try {
    if (!Koutye) return res.status(500).json({ error: 'agent models are not loaded' });
    const b = req.body || {}, key = refPhoneKey(b.phone);
    const k = await koutyeByCode(b.code);
    if (!k || !k.user) return res.status(404).json({ error: 'no_code' });
    if (!key || key.length < 8) return res.status(409).json({ error: 'not_this_phone' });
    const user = await User.findById(k.user._id).select('+password role phone name');
    if (!user) return res.status(404).json({ error: 'no_account' });
    if (user.role !== 'customer') return res.status(409).json({ error: 'own_account', role: user.role });
    /* 4 Nov 2026 (Jennifer, Louisena …8403 → …8703): the badge phone was corrected, the account kept the typo.
       Same code AND same name AND the corrected number belongs to no other account ⇒ the account takes the badge
       phone (login + WhatsApp + payout number when they held the old typo). Anything else stays refused. */
    let phoneFixed = null;
    if (refPhoneKey(user.phone) !== key) {
      if (!normName(b.name) || normName(b.name) !== normName(user.name)) return res.status(409).json({ error: 'not_this_phone' });
      const others = await User.find({ phone: tailRe(key), _id: { $ne: user._id } }).select('_id').limit(1).lean();
      if (others.length) return res.status(409).json({ error: 'phone_in_use' });
      const oldKey = refPhoneKey(user.phone), newPhone = String(b.phone || '').replace(/[^0-9+]/g, '').slice(0, 20);
      phoneFixed = { from: user.phone, to: newPhone };
      user.phone = newPhone;
      const kset = {};
      if (refPhoneKey(k.whatsapp) === oldKey) kset.whatsapp = newPhone;
      if (k.payoutDetails && refPhoneKey(k.payoutDetails.phone) === oldKey) kset['payoutDetails.phone'] = newPhone;
      if (Object.keys(kset).length) await Koutye.updateOne({ _id: k._id }, { $set: kset });
    }
    const tempPin = String(crypto.randomInt(1000, 10000));
    user.password = tempPin;
    await user.save();
    try { require('../services/activity').record(consoleActor(req), 'koutye.new_pin',
      { targetType: 'User', targetId: user._id, targetLabel: k.koutyeCode + ' ' + String(b.by || 'console').slice(0, 60) }); } catch (e) {}
    if (phoneFixed) try { require('../services/activity').record(consoleActor(req), 'koutye.phone_fix',
      { targetType: 'User', targetId: user._id, targetLabel: k.koutyeCode + ' ' + phoneFixed.from + ' -> ' + phoneFixed.to }); } catch (e) {}
    console.log('[AJAN PIN] new PIN made for ' + k.koutyeCode);
    res.json({ success: true, tempPin, phone: user.phone, code: k.koutyeCode, phoneFixed: !!phoneFixed });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

router.get('/ajan-code', ajanLookup);
router.post('/ajan-code/new-pin', ajanNewPin);
router.post('/ajan-code', ajanCreate);
router.post('/ajan-code/rename', ajanRename);
router.post('/ajan-performance', ajanPerformance);

/* The same three, for haitibiznis-api's console server to server (mounted in
   server.js behind the shared INTERNAL_SERVICE_KEY), so Jennifer needs only the
   one console code she already has. */
router.ajan = { lookup: ajanLookup, create: ajanCreate, performance: ajanPerformance, rename: ajanRename, newPin: ajanNewPin };

module.exports = router;
