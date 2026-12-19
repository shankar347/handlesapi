const Payment = require('../models/Payment');
const User = require('../models/User');
const { success, failure } = require('../utils/apiResponse');
const packageCatalogService = require('../services/packageCatalogService');
const { parsePaging, pagingMeta } = require('../utils/paginate');

const packageStats = async (req, res, next) => {
  try {
    const stats = await packageCatalogService.getDashboardStats();
    return success(res, { message: 'Package stats loaded', data: { stats } });
  } catch (error) {
    return next(error);
  }
};

const listPackages = async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePaging(req.query, { defaultLimit: 10, maxLimit: 100 });
    const all = await packageCatalogService.listPackagesAdmin({
      kind: req.query.kind,
      status: req.query.status,
      q: req.query.q,
    });
    const stats = await packageCatalogService.getDashboardStats();
    const packages = all.slice(skip, skip + limit);
    return success(res, {
      message: 'Packages loaded',
      data: { packages, stats },
      pagination: pagingMeta(page, limit, all.length),
    });
  } catch (error) {
    return next(error);
  }
};

const getPackage = async (req, res, next) => {
  try {
    const pkg = await packageCatalogService.getPackageAdmin(req.params.id);
    return success(res, { message: 'Package loaded', data: { package: pkg } });
  } catch (error) {
    if (error.statusCode) {
      return failure(res, { message: error.message, statusCode: error.statusCode });
    }
    return next(error);
  }
};

const createPackage = async (req, res, next) => {
  try {
    const pkg = await packageCatalogService.createPackage(req.body || {});
    return success(res, {
      message: 'Package created',
      statusCode: 201,
      data: { package: pkg },
    });
  } catch (error) {
    if (error.statusCode) {
      return failure(res, {
        message: error.message,
        statusCode: error.statusCode,
        data: error.details ? { errors: error.details } : null,
      });
    }
    return next(error);
  }
};

const updatePackage = async (req, res, next) => {
  try {
    const pkg = await packageCatalogService.updatePackage(req.params.id, req.body || {});
    return success(res, { message: 'Package updated', data: { package: pkg } });
  } catch (error) {
    if (error.statusCode) {
      return failure(res, {
        message: error.message,
        statusCode: error.statusCode,
        data: error.details ? { errors: error.details } : null,
      });
    }
    return next(error);
  }
};

const patchPackageStatus = async (req, res, next) => {
  try {
    const pkg = await packageCatalogService.setPackageStatus(
      req.params.id,
      req.body?.status,
    );
    return success(res, { message: 'Package status updated', data: { package: pkg } });
  } catch (error) {
    if (error.statusCode) {
      return failure(res, { message: error.message, statusCode: error.statusCode });
    }
    return next(error);
  }
};

const removePackage = async (req, res, next) => {
  try {
    const result = await packageCatalogService.deletePackage(req.params.id);
    return success(res, {
      message:
        result.mode === 'archived'
          ? result.activeSubscribers > 0
            ? `Package archived. ${result.activeSubscribers} active subscriber(s) keep their access.`
            : 'Package archived to preserve purchase history.'
          : 'Package deleted',
      data: result,
    });
  } catch (error) {
    if (error.statusCode) {
      return failure(res, { message: error.message, statusCode: error.statusCode });
    }
    return next(error);
  }
};

const listPayments = async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePaging(req.query, { defaultLimit: 20, maxLimit: 100 });
    const status = req.query.status;
    const filter = {};
    if (status) filter.status = status;

    const total = await Payment.countDocuments(filter);
    const payments = await Payment.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    const userIds = [...new Set(payments.map((row) => String(row.userId)))];
    const users = await User.find({ _id: { $in: userIds } })
      .select('email')
      .lean();
    const emailById = new Map(users.map((u) => [String(u._id), u.email]));

    return success(res, {
      message: 'Payments loaded',
      pagination: pagingMeta(page, limit, total),
      data: {
        payments: payments.map((row) => ({
          id: String(row._id),
          userId: String(row.userId),
          email: emailById.get(String(row.userId)) || '',
          planId: row.planId,
          amount: row.amount,
          currency: row.currency || 'INR',
          status: row.status,
          provider: row.provider,
          razorpayOrderId: row.razorpayOrderId || '',
          razorpayPaymentId: row.razorpayPaymentId || '',
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        })),
      },
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  packageStats,
  listPackages,
  getPackage,
  createPackage,
  updatePackage,
  patchPackageStatus,
  removePackage,
  listPayments,
};
