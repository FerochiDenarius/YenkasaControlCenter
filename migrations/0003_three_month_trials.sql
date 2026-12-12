-- New trials only; preserve previously granted subscription expiry dates.
UPDATE system_settings SET setting_value = '3', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE setting_key = 'trial_months';
UPDATE subscription_plans SET trial_months = 3, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE trial_months = 6;
