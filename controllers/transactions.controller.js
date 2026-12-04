import Stripe from 'stripe';
import Transaction from '../models/Transaction.js';
import User from '../models/User.js';
import Booking from '../models/Bookings.js';
import { getStripe } from '../utils/stripe.js';

const hasActivePremium = (vendor) => Boolean(
  vendor?.subscriptionPlan === 'premium' && vendor.stripeSubscriptionId &&
  (!vendor.subscriptionExpiresAt || new Date(vendor.subscriptionExpiresAt).getTime() > Date.now())
);

export const createCheckoutSession = async (req, res) => {
  try {
    const vendor = await User.findById(req.user._id);
    if (!vendor) return res.status(404).json({ message: 'Vendor not found' });
    if (vendor.role !== 'vendor') return res.status(403).json({ message: 'Vendor account required' });
    if (hasActivePremium(vendor)) return res.status(409).json({ message: 'Vendor already has Premium' });
    const appUrl = process.env.FRONTEND_URL || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
    const stripe = getStripe();
    const sessionParams = {
      mode: 'subscription',
      customer_email: vendor.email,
      client_reference_id: String(vendor._id),
      metadata: { vendorId: String(vendor._id), plan: 'premium' },
      subscription_data: { metadata: { vendorId: String(vendor._id), plan: 'premium' } },
      success_url: `${appUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${appUrl}/payment/cancel`,
    };
    if (process.env.STRIPE_PRICE_ID) sessionParams.line_items = [{ price: process.env.STRIPE_PRICE_ID, quantity: 1 }];
    else sessionParams.line_items = [{ price_data: { currency: 'usd', unit_amount: 4900, recurring: { interval: 'month' }, product_data: { name: 'WedPlan Premium Vendor' } }, quantity: 1 }];
    const session = await stripe.checkout.sessions.create(sessionParams);
    try {
      await Transaction.create({
        vendorId: String(vendor._id), vendorName: vendor.name, vendorEmail: vendor.email,
        plan: 'premium', amount: 49, currency: 'usd', stripeSessionId: session.id,
        status: 'pending',
      });
    } catch (error) {
      // A fast webhook may have recorded this completed session before this insert.
      if (error.code !== 11000) throw error;
      const alreadyRecorded = await Transaction.findOne({ stripeSessionId: session.id });
      if (!alreadyRecorded) throw error;
    }
    return res.status(201).json({ url: session.url, sessionId: session.id });
  } catch (err) {
    console.error('Error creating Stripe Checkout session:', err);
    return res.status(500).json({ message: 'Unable to start checkout' });
  }
};

export const createBookingCheckoutSession = async (req, res) => {
  try {
    const booking = await Booking.findById(req.params.id);
    if (!booking) return res.status(404).json({ message: 'Booking not found' });
    if (booking.customerId !== req.user._id) return res.status(403).json({ message: 'You do not own this booking' });
    if (booking.status !== 'accepted') return res.status(400).json({ message: 'The vendor must accept this booking before payment.' });
    if (booking.paymentStatus === 'paid') return res.status(409).json({ message: 'This booking is already paid.' });

    const vendor = await User.findById(booking.vendorId);
    if (!vendor?.stripeAccountId || vendor.stripeConnectStatus !== 'ready') {
      return res.status(409).json({ message: 'The vendor has not finished Stripe payout onboarding.' });
    }
    const amount = Math.round(Number(booking.estimatedPrice) * 100);
    if (!Number.isSafeInteger(amount) || amount < 50) {
      return res.status(400).json({ message: 'This booking does not have a valid payment amount.' });
    }

    const stripe = getStripe();
    if (booking.stripeSessionId) {
      const existing = await stripe.checkout.sessions.retrieve(booking.stripeSessionId).catch(() => null);
      if (existing?.status === 'open' && existing.url) {
        return res.status(200).json({ url: existing.url, sessionId: existing.id });
      }
      if (existing?.payment_status === 'paid' || (existing?.status === 'complete' && booking.paymentStatus !== 'failed')) {
        return res.status(409).json({ message: 'Payment is already complete or still being confirmed.' });
      }
    }

    const feePercent = Number(process.env.STRIPE_BOOKING_FEE_PERCENT || 0);
    if (!Number.isFinite(feePercent) || feePercent < 0 || feePercent > 100) {
      return res.status(500).json({ message: 'STRIPE_BOOKING_FEE_PERCENT must be between 0 and 100.' });
    }
    const applicationFeeAmount = Math.round((amount * feePercent) / 100);
    const appUrl = (process.env.FRONTEND_URL || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/$/, '');
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      customer_email: booking.customerEmail || undefined,
      line_items: [{
        price_data: {
          currency: 'usd',
          unit_amount: amount,
          product_data: { name: booking.serviceName || 'Wedding service booking' },
        },
        quantity: 1,
      }],
      metadata: { bookingId: String(booking._id), vendorId: String(vendor._id) },
      payment_intent_data: {
        transfer_data: { destination: vendor.stripeAccountId },
        ...(applicationFeeAmount > 0 ? { application_fee_amount: applicationFeeAmount } : {}),
        metadata: { bookingId: String(booking._id), vendorId: String(vendor._id) },
      },
      success_url: `${appUrl}/dashboard/customer?tab=bookings&payment=success`,
      cancel_url: `${appUrl}/dashboard/customer?tab=bookings&payment=cancelled`,
    }, {
      idempotencyKey: `booking-checkout-${booking._id}-${new Date(booking.updatedAt || booking.createdAt).getTime()}`,
    });

    booking.paymentStatus = 'pending';
    booking.stripeSessionId = session.id;
    await booking.save();
    await Transaction.findOneAndUpdate(
      { stripeSessionId: session.id },
      {
        $set: {
          vendorId: String(vendor._id), vendorName: vendor.name, vendorEmail: vendor.email,
          plan: 'booking', bookingId: String(booking._id), amount: amount / 100,
          currency: 'usd', status: 'pending',
        },
        $setOnInsert: { stripeSessionId: session.id },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    return res.status(201).json({ url: session.url, sessionId: session.id });
  } catch (error) {
    console.error('Error creating booking Checkout session:', error);
    return res.status(500).json({ message: 'Unable to start booking payment' });
  }
};

export const createBillingPortalSession = async (req, res) => {
  try {
    const vendor = await User.findById(req.user._id);
    if (!vendor?.stripeCustomerId) return res.status(404).json({ message: 'No Stripe customer profile was found' });
    const appUrl = process.env.FRONTEND_URL || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
    const session = await getStripe().billingPortal.sessions.create({
      customer: vendor.stripeCustomerId,
      return_url: `${appUrl}/dashboard/vendor?tab=subscription`,
    });
    return res.status(200).json({ url: session.url });
  } catch (err) {
    console.error('Error creating Stripe billing portal session:', err);
    return res.status(500).json({ message: 'Unable to open subscription management' });
  }
};

export const handleStripeWebhook = async (req, res) => {
  let event;
  try {
    const stripe = getStripe();
    event = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    return res.status(400).send(`Webhook signature verification failed: ${err.message}`);
  }

  try {
    if (event.type === 'v2.core.account.updated') {
      const eventAccount = event.data.object;
      const account = await stripe.v2.core.accounts.retrieve(eventAccount.id, {
        include: ['configuration.recipient'],
      });
      const transferStatus = account.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status;
      const status = transferStatus === 'active' ? 'ready' : transferStatus === 'rejected' ? 'restricted' : 'pending';
      await User.findOneAndUpdate({ stripeAccountId: account.id }, { $set: { stripeConnectStatus: status } });
      return res.json({ received: true });
    }

    if (event.type === 'customer.subscription.created' || event.type === 'customer.subscription.updated') {
      const subscription = event.data.object;
      const transaction = await Transaction.findOne({ stripeSubscriptionId: subscription.id });
      const vendorId = subscription.metadata?.vendorId || transaction?.vendorId;
      if (vendorId) {
        const vendor = await User.findById(vendorId);
        if (vendor && vendor.role === 'vendor') {
          vendor.stripeSubscriptionId = subscription.id;
          vendor.stripeCustomerId = subscription.customer || vendor.stripeCustomerId;
          vendor.subscriptionPlan = ['active', 'trialing'].includes(subscription.status) ? 'premium' : 'free';
          await vendor.save();
        }
      }
      return res.json({ received: true });
    }

    if (['checkout.session.completed', 'checkout.session.async_payment_succeeded', 'checkout.session.async_payment_failed'].includes(event.type)) {
      const session = event.data.object;
      if (session.mode === 'payment' && session.metadata?.bookingId) {
        const paymentSucceeded = event.type === 'checkout.session.async_payment_succeeded' || session.payment_status === 'paid';
        const paymentFailed = event.type === 'checkout.session.async_payment_failed';
        const booking = await Booking.findOne({ _id: session.metadata.bookingId, stripeSessionId: session.id });
        if (booking && (paymentSucceeded || paymentFailed)) {
          booking.paymentStatus = paymentSucceeded ? 'paid' : 'failed';
          booking.stripePaymentIntentId = session.payment_intent || undefined;
          await booking.save();
          await Transaction.findOneAndUpdate(
            { stripeSessionId: session.id },
            { $set: { status: paymentSucceeded ? 'succeeded' : 'failed', updatedAt: new Date() } }
          );
        }
        return res.json({ received: true });
      }

      const vendorId = session.metadata?.vendorId || session.client_reference_id;
      const paymentSucceeded = event.type === 'checkout.session.async_payment_succeeded' || session.payment_status === 'paid';
      const paymentFailed = event.type === 'checkout.session.async_payment_failed';
      const transaction = await Transaction.findOneAndUpdate(
        { stripeSessionId: session.id },
        { $set: {
          status: paymentSucceeded ? 'succeeded' : paymentFailed ? 'failed' : 'pending',
          amount: (session.amount_total ?? 4900) / 100,
          currency: session.currency || 'usd',
          stripeSubscriptionId: session.subscription || undefined,
          updatedAt: new Date(),
        } },
        { new: true }
      );
      if (!transaction && paymentSucceeded && vendorId) {
        await Transaction.create({
          vendorId: String(vendorId), vendorName: session.customer_details?.name || 'Vendor',
          vendorEmail: session.customer_details?.email || session.customer_email || '',
          plan: 'premium', amount: (session.amount_total ?? 4900) / 100,
          currency: session.currency || 'usd', stripeSessionId: session.id,
          stripeSubscriptionId: session.subscription || undefined, status: 'succeeded',
        });
      }
      if ((transaction || paymentSucceeded) && paymentSucceeded && vendorId) {
        const vendor = await User.findById(vendorId);
        if (vendor && vendor.role === 'vendor') {
          vendor.subscriptionPlan = 'premium';
          vendor.subscriptionExpiresAt = null;
          vendor.stripeSubscriptionId = session.subscription || undefined;
          vendor.stripeCustomerId = session.customer || undefined;
          await vendor.save();
        }
      }
    } else if (event.type === 'invoice.payment_failed' || event.type === 'customer.subscription.deleted') {
      const object = event.data.object;
      const subscriptionId = object.subscription || object.parent?.subscription_details?.subscription || object.id;
      const transaction = await Transaction.findOne({ stripeSubscriptionId: subscriptionId });
      if (transaction) {
        if (event.type === 'invoice.payment_failed' && transaction.status === 'pending') transaction.status = 'failed';
        await transaction.save();
        const vendor = await User.findById(transaction.vendorId);
        if (vendor) {
          vendor.subscriptionPlan = 'free';
          vendor.subscriptionExpiresAt = null;
          vendor.stripeSubscriptionId = undefined;
          await vendor.save();
        }
      }
    }
    return res.json({ received: true });
  } catch (err) {
    console.error('Stripe webhook processing failed:', err);
    return res.status(500).json({ message: 'Webhook processing failed' });
  }
};

export const getAllTransactions = async (req, res) => {
  try {
    const filter = req.user.role === 'vendor' ? { vendorId: req.user._id } : {};
    if (req.user.role === 'admin' && req.query.vendorId) filter.vendorId = req.query.vendorId;
    const transactions = await Transaction.find(filter).sort({ createdAt: -1 }).lean();
    return res.status(200).json(transactions);
  } catch (err) {
    console.error('Error fetching transactions:', err);
    return res.status(500).json({ message: 'Internal server error' });
  }
};
