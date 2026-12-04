import User from '../models/User.js';
import { getStripe } from '../utils/stripe.js';

const getFrontendUrl = () =>
  (process.env.FRONTEND_URL || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/$/, '');

export const createConnectAccountLink = async (req, res) => {
  try {
    const vendor = await User.findById(req.user._id);
    if (!vendor || vendor.role !== 'vendor') {
      return res.status(404).json({ message: 'Vendor account not found' });
    }

    const stripe = getStripe();
    let accountId = vendor.stripeAccountId;
    const isNewAccount = !accountId;
    if (!accountId) {
      const country = (process.env.STRIPE_CONNECT_ACCOUNT_COUNTRY || 'US').toLowerCase();
      const account = await stripe.v2.core.accounts.create(
        {
          contact_email: vendor.email,
          display_name: vendor.businessName || vendor.name,
          identity: { country },
          dashboard: 'express',
          configuration: {
            recipient: {
              capabilities: {
                stripe_balance: { stripe_transfers: { requested: true } },
              },
            },
          },
          defaults: {
            currency: 'usd',
            responsibilities: {
              fees_collector: 'application',
              losses_collector: 'application',
              requirements_collector: 'stripe',
            },
          },
          metadata: { wedplanVendorId: String(vendor._id) },
          include: ['configuration.recipient', 'requirements'],
        },
        { idempotencyKey: `wedplan-connect-${vendor._id}` }
      );
      accountId = account.id;
      vendor.stripeAccountId = accountId;
      vendor.stripeConnectStatus = 'pending';
      await vendor.save();
    }

    const frontendUrl = getFrontendUrl();
    const useCase = isNewAccount ? 'account_onboarding' : 'account_update';
    const link = await stripe.v2.core.accountLinks.create({
      account: accountId,
      use_case: {
        type: useCase,
        [useCase]: {
          refresh_url: `${frontendUrl}/dashboard/vendor?tab=subscription&connect=refresh`,
          return_url: `${frontendUrl}/dashboard/vendor?tab=subscription&connect=return`,
        },
      },
    });

    return res.status(200).json({ url: link.url, status: vendor.stripeConnectStatus });
  } catch (error) {
    console.error('Error creating Stripe Connect onboarding link:', error);
    return res.status(500).json({ message: 'Unable to start vendor payout onboarding' });
  }
};

export const getConnectStatus = async (req, res) => {
  const vendor = await User.findById(req.user._id).select('stripeAccountId stripeConnectStatus');
  if (!vendor) return res.status(404).json({ message: 'Vendor account not found' });
  return res.status(200).json({
    connected: Boolean(vendor.stripeAccountId),
    status: vendor.stripeConnectStatus || 'not_started',
  });
};
