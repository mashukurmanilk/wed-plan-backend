import mongoose from 'mongoose';
import dotenv from 'dotenv';
import Service from '../models/Services.js';
import { INITIAL_SERVICES } from './seedData.js';

dotenv.config();

const mongoUri = process.env.MONGODB_DIRECT_URI || process.env.MONGODB_URI;

if (!mongoUri) {
  console.error('MONGODB_URI is not configured.');
  process.exit(1);
}

async function seedServices() {
  try {
    await mongoose.connect(mongoUri, { dbName: 'wedplan', serverSelectionTimeoutMS: 10000 });

    const publicListings = INITIAL_SERVICES.filter(
      (service) => service.status === 'approved' && service.isActive
    );
    const listingIds = publicListings.map(({ _id }) => _id);
    const existing = await Service.find({ _id: { $in: listingIds } }).select('_id').lean();
    const existingIds = new Set(existing.map(({ _id }) => _id));
    const missingListings = publicListings.filter(({ _id }) => !existingIds.has(_id));

    if (missingListings.length > 0) {
      await Service.insertMany(missingListings);
    }

    const visibleCount = await Service.countDocuments({ status: 'approved', isActive: true });
    console.log(`Inserted ${missingListings.length} listings; ${visibleCount} approved, active services are now available.`);
  } catch (error) {
    console.error('Service seed error:', error.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

await seedServices();
