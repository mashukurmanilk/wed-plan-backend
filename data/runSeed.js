import mongoose from 'mongoose';
import dotenv from 'dotenv';
import User from '../models/User.js';
import Service from '../models/Services.js';
import Booking from '../models/Bookings.js';
import Transaction from '../models/Transaction.js';
import {
  INITIAL_USERS,
  INITIAL_SERVICES,
  INITIAL_BOOKINGS,
  INITIAL_TRANSACTIONS,
} from './seedData.js';

dotenv.config();

const MONGO_URI = process.env.MONGODB_DIRECT_URI || process.env.MONGODB_URI;

if (!MONGO_URI) {
  console.error('MONGODB_URI is not configured.');
  process.exit(1);
}

async function runSeed() {
  try {
    await mongoose.connect(MONGO_URI, { dbName: 'wedplan' });
    console.log('Connected to MongoDB Atlas (wedplan)');

    for (const user of INITIAL_USERS) {
      await User.findByIdAndUpdate(user._id, user, { upsert: true, new: true });
    }
    for (const service of INITIAL_SERVICES) {
      await Service.findByIdAndUpdate(service._id, service, { upsert: true, new: true });
    }
    for (const booking of INITIAL_BOOKINGS) {
      await Booking.findByIdAndUpdate(booking._id, booking, { upsert: true, new: true });
    }
    for (const txn of INITIAL_TRANSACTIONS) {
      await Transaction.findByIdAndUpdate(txn._id, txn, { upsert: true, new: true });
    }

    console.log('Seeded database counts:', {
      users: await User.countDocuments(),
      services: await Service.countDocuments(),
      bookings: await Booking.countDocuments(),
      transactions: await Transaction.countDocuments(),
    });
    process.exit(0);
  } catch (err) {
    console.error('Seed error:', err);
    process.exit(1);
  }
}

runSeed();
