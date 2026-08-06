import { SetMetadata } from '@nestjs/common';

export const ANALYTICS_FEATURE_KEY = 'analyticsFeature';

export type AnalyticsFeature = 'dashboards' | 'predictive' | 'chatbot' | 'reports';

/**
 * Marks a controller/route as an analytics feature so AnalyticsAccessGuard can enforce the
 * company's Module 25 analytics access-control role overrides on top of the static @Roles guard.
 */
export const AnalyticsFeatureAccess = (feature: AnalyticsFeature) =>
  SetMetadata(ANALYTICS_FEATURE_KEY, feature);
