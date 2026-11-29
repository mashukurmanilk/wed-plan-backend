import Service from '../models/Services.js';
import User from '../models/User.js';

const hasActivePremium = (vendor) => Boolean(
  vendor && vendor.subscriptionPlan === 'premium' && vendor.stripeSubscriptionId &&
  (!vendor.subscriptionExpiresAt || new Date(vendor.subscriptionExpiresAt).getTime() > Date.now())
);

export const getAllServices = async (req, res) => {
  try {
    const { category, status, isActive, vendorId, search, featured, limit } = req.query;
    const andConditions = [];

    const role = req.user?.role;

    // RBAC visibility: public & customers only see approved + active services
    if (!req.user || role === 'customer') {
      andConditions.push({ status: 'approved', isActive: true });
    } else if (role === 'vendor') {
      if (vendorId && vendorId === req.user._id) {
        andConditions.push({ vendorId: req.user._id });
      } else {
        andConditions.push({
          $or: [
            { status: 'approved', isActive: true },
            { vendorId: req.user._id },
          ],
        });
      }
    } else if (role === 'admin') {
      if (status) andConditions.push({ status });
      if (isActive !== undefined) {
        andConditions.push({ isActive: isActive === 'true' || isActive === true });
      }
      if (vendorId) andConditions.push({ vendorId });
    }

    if (category && category !== 'All' && category !== 'All Categories') {
      andConditions.push({ $or: [{ category }, { catagory: category }] });
    }

    if (featured !== undefined) {
      andConditions.push({ featured: featured === 'true' || featured === true });
    }

    if (search && search.trim()) {
      const regex = new RegExp(search.trim(), 'i');
      andConditions.push({
        $or: [
          { serviceName: regex },
          { description: regex },
          { vendorName: regex },
          { location: regex },
        ],
      });
    }

    const filter = andConditions.length > 0 ? { $and: andConditions } : {};
    let query = Service.find(filter).sort({ createdAt: -1 });

    if (limit) {
      query = query.limit(parseInt(limit, 10));
    }

    const services = await query.exec();
    return res.status(200).json(services);
  } catch (err) {
    console.error('Error fetching services:', err);
    return res.status(500).json({ message: 'Internal server error', error: err.message });
  }
};

export const getServiceById = async (req, res) => {
  try {
    const service = await Service.findById(req.params.id);
    if (!service) {
      return res.status(404).json({ message: 'Service not found' });
    }

    const isOwner = req.user && service.vendorId === req.user._id;
    const isAdmin = req.user?.role === 'admin';
    if (!isOwner && !isAdmin && (service.status !== 'approved' || !service.isActive)) {
      return res.status(404).json({ message: 'Service not found or unavailable' });
    }

    return res.status(200).json(service);
  } catch (err) {
    console.error('Error fetching service by ID:', err);
    return res.status(500).json({ message: 'Internal server error', error: err.message });
  }
};

export const createService = async (req, res) => {
  try {
    const {
      serviceName,
      category,
      description,
      price,
      priceUnit,
      location,
      images,
      features,
    } = req.body;

    const vendorId = req.user._id;

    if (!serviceName || !category || !description || price === undefined || !location) {
      return res.status(400).json({ message: 'Missing required service fields' });
    }

    // Check vendor's subscription plan & active service count
    const vendor = await User.findById(vendorId);
    const isFreePlan = !hasActivePremium(vendor);

    if (isFreePlan) {
      const activeCount = await Service.countDocuments({
        vendorId,
        isActive: true,
      });

      if (activeCount >= 3) {
        return res.status(403).json({
          message: 'Free tier vendors can publish a maximum of 3 active services. Please upgrade to Premium.',
        });
      }
    }

    const serviceData = {
      _id: `srv_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      serviceName,
      vendorId,
      vendorName: vendor?.name || req.user.name || 'Wedding Vendor',
      vendorBusinessName: vendor?.businessName || vendor?.name || req.user.name,
      vendorAvatar: vendor?.image,
      vendorRating: 5.0,
      vendorReviewCount: 1,
      category,
      catagory: category,
      description,
      price,
      priceUnit: priceUnit || 'Starting Package',
      location,
      images: Array.isArray(images) ? images : [],
      features: Array.isArray(features) ? features : [],
      status: 'pending',
      isActive: true,
      featured: false,
    };

    const service = new Service(serviceData);
    await service.save();

    return res.status(201).json(service);
  } catch (err) {
    console.error('Error creating service:', err);
    return res.status(500).json({ message: 'Internal server error', error: err.message });
  }
};

export const updateService = async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await Service.findById(id);
    if (!existing) {
      return res.status(404).json({ message: 'Service not found' });
    }

    if (existing.vendorId !== req.user._id && req.user.role !== 'admin') {
      return res.status(403).json({ message: 'Forbidden: You do not own this service' });
    }

    const updateData = { ...req.body, updatedAt: new Date() };
    delete updateData._id;
    delete updateData.vendorId;
    if (req.user.role !== 'admin') {
      delete updateData.status;
      delete updateData.featured;
    }

    if (updateData.category) {
      updateData.catagory = updateData.category;
    }

    const service = await Service.findByIdAndUpdate(id, updateData, { new: true });
    return res.status(200).json(service);
  } catch (err) {
    console.error('Error updating service:', err);
    return res.status(500).json({ message: 'Internal server error', error: err.message });
  }
};

export const deleteService = async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await Service.findById(id);
    if (!existing) {
      return res.status(404).json({ message: 'Service not found' });
    }

    if (existing.vendorId !== req.user._id && req.user.role !== 'admin') {
      return res.status(403).json({ message: 'Forbidden: You do not own this service' });
    }

    await Service.findByIdAndDelete(id);
    return res.status(200).json({ message: 'Service deleted successfully', id });
  } catch (err) {
    console.error('Error deleting service:', err);
    return res.status(500).json({ message: 'Internal server error', error: err.message });
  }
};

export const toggleServiceActive = async (req, res) => {
  try {
    const { id } = req.params;
    const service = await Service.findById(id);
    if (!service) {
      return res.status(404).json({ message: 'Service not found' });
    }

    if (service.vendorId !== req.user._id && req.user.role !== 'admin') {
      return res.status(403).json({ message: 'Forbidden: You do not own this service' });
    }

    // If activating, verify free plan limit
    if (!service.isActive) {
      const vendor = await User.findById(service.vendorId);
      const isFreePlan = !hasActivePremium(vendor);
      if (isFreePlan) {
        const activeCount = await Service.countDocuments({
          vendorId: service.vendorId,
          isActive: true,
        });
        if (activeCount >= 3) {
          return res.status(403).json({
            message: 'Free tier limit reached (maximum 3 active services). Please upgrade to Premium.',
          });
        }
      }
    }

    service.isActive = !service.isActive;
    service.updatedAt = new Date();
    await service.save();

    return res.status(200).json(service);
  } catch (err) {
    console.error('Error toggling service active:', err);
    return res.status(500).json({ message: 'Internal server error', error: err.message });
  }
};

export const updateServiceStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!['pending', 'approved', 'rejected'].includes(status)) {
      return res.status(400).json({ message: 'Invalid status value' });
    }

    const service = await Service.findByIdAndUpdate(
      id,
      { status, updatedAt: new Date() },
      { new: true }
    );

    if (!service) {
      return res.status(404).json({ message: 'Service not found' });
    }

    return res.status(200).json(service);
  } catch (err) {
    console.error('Error updating service status:', err);
    return res.status(500).json({ message: 'Internal server error', error: err.message });
  }
};
