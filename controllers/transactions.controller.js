import Stripe from 'stripe';
import Transaction from '../models/Transaction.js';
import User from '../models/User.js';

const getStripe = () => {
  if (!process.env.STRIPE_SECRET_KEY?.startsWith('sk_test_')) throw new Error('Configure a Stripe test-mode secret key');
  return new Stripe(process.env.STRIPE_SECRET_KEY);
};

export const createCheckoutSession = async (req, res) => {
  try {
    const vendor = await User.findById(req.user._id);
    if (!vendor) return res.status(404).json({ message: 'Vendor not found' });
    if (vendor.role !== 'vendor') return res.status(403).json({ message: 'Vendor account required' });
    if (vendor.subscriptionPlan === 'premium') return res.status(409).json({ message: 'Vendor already has Premium' });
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

export const handleStripeWebhook = async (req, res) => {
  let event;
  try {
    const stripe = getStripe();
    event = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    return res.status(400).send(`Webhook signature verification failed: ${err.message}`);
  }

  try {
    if (event.type === 'checkout.session.completed') {
      const session = event.data.object;
      const vendorId = session.metadata?.vendorId || session.client_reference_id;
      const transaction = await Transaction.findOneAndUpdate(
        { stripeSessionId: session.id },
        { $set: {
          status: 'succeeded',
          amount: (session.amount_total || 4900) / 100,
          currency: session.currency || 'usd',
          stripeSubscriptionId: session.subscription || undefined,
          updatedAt: new Date(),
        } },
        { new: true }
      );
      if (!transaction && session.payment_status === 'paid' && vendorId) {
        await Transaction.create({
          vendorId: String(vendorId), vendorName: session.customer_details?.name || 'Vendor',
          vendorEmail: session.customer_details?.email || session.customer_email || '',
          plan: 'premium', amount: (session.amount_total || 4900) / 100,
          currency: session.currency || 'usd', stripeSessionId: session.id,
          stripeSubscriptionId: session.subscription || undefined, status: 'succeeded',
        });
      }
      if ((transaction || session.payment_status === 'paid') && session.payment_status === 'paid' && vendorId) {
        const vendor = await User.findById(vendorId);
        if (vendor && vendor.role === 'vendor') {
          vendor.subscriptionPlan = 'premium';
          vendor.subscriptionExpiresAt = null;
          vendor.stripeSubscriptionId = session.subscription || undefined;
          await vendor.save();
        }
      }
    } else if (event.type === 'invoice.payment_failed' || event.type === 'customer.subscription.deleted') {
      const object = event.data.object;
      const subscriptionId = object.subscription || object.id;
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
