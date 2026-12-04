import Stripe from 'stripe';

export const getStripe = () => {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!/^sk_(test|live)_/.test(secretKey || '')) {
    throw new Error('Configure a Stripe secret key in the backend environment');
  }
  return new Stripe(secretKey);
};
