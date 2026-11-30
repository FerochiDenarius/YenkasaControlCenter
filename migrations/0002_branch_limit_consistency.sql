DROP TRIGGER IF EXISTS enforce_branch_limit_before_insert;
DROP TRIGGER IF EXISTS enforce_branch_limit_before_activation;

-- Branches are company-wide locations. Every active product subscription must
-- authorize the full set of active branches; the tightest finite entitlement wins.
CREATE TRIGGER enforce_branch_limit_before_insert
BEFORE INSERT ON branches
WHEN NEW.status = 'ACTIVE'
BEGIN
  SELECT CASE WHEN
    (
      NOT EXISTS (
        SELECT 1 FROM subscriptions s
        WHERE s.company_id = NEW.company_id
          AND s.status IN ('TRIAL','ACTIVE','GRACE_PERIOD','COMPLIMENTARY')
      ) AND (SELECT COUNT(*) FROM branches b WHERE b.company_id = NEW.company_id AND b.status = 'ACTIVE') >= 1
    ) OR (
      EXISTS (
        SELECT 1 FROM subscriptions s
        JOIN subscription_plans sp ON sp.id = s.plan_id
        WHERE s.company_id = NEW.company_id
          AND s.status IN ('TRIAL','ACTIVE','GRACE_PERIOD','COMPLIMENTARY')
          AND COALESCE(s.max_branches_override, sp.max_branches) IS NOT NULL
      ) AND (SELECT COUNT(*) FROM branches b WHERE b.company_id = NEW.company_id AND b.status = 'ACTIVE') >= (
        SELECT MIN(COALESCE(s.max_branches_override, sp.max_branches))
        FROM subscriptions s
        JOIN subscription_plans sp ON sp.id = s.plan_id
        WHERE s.company_id = NEW.company_id
          AND s.status IN ('TRIAL','ACTIVE','GRACE_PERIOD','COMPLIMENTARY')
          AND COALESCE(s.max_branches_override, sp.max_branches) IS NOT NULL
      )
    )
  THEN RAISE(ABORT, 'subscription branch limit reached') END;
END;

CREATE TRIGGER enforce_branch_limit_before_activation
BEFORE UPDATE OF status ON branches
WHEN NEW.status = 'ACTIVE' AND OLD.status != 'ACTIVE'
BEGIN
  SELECT CASE WHEN
    (
      NOT EXISTS (
        SELECT 1 FROM subscriptions s
        WHERE s.company_id = NEW.company_id
          AND s.status IN ('TRIAL','ACTIVE','GRACE_PERIOD','COMPLIMENTARY')
      ) AND (SELECT COUNT(*) FROM branches b WHERE b.company_id = NEW.company_id AND b.status = 'ACTIVE') >= 1
    ) OR (
      EXISTS (
        SELECT 1 FROM subscriptions s
        JOIN subscription_plans sp ON sp.id = s.plan_id
        WHERE s.company_id = NEW.company_id
          AND s.status IN ('TRIAL','ACTIVE','GRACE_PERIOD','COMPLIMENTARY')
          AND COALESCE(s.max_branches_override, sp.max_branches) IS NOT NULL
      ) AND (SELECT COUNT(*) FROM branches b WHERE b.company_id = NEW.company_id AND b.status = 'ACTIVE') >= (
        SELECT MIN(COALESCE(s.max_branches_override, sp.max_branches))
        FROM subscriptions s
        JOIN subscription_plans sp ON sp.id = s.plan_id
        WHERE s.company_id = NEW.company_id
          AND s.status IN ('TRIAL','ACTIVE','GRACE_PERIOD','COMPLIMENTARY')
          AND COALESCE(s.max_branches_override, sp.max_branches) IS NOT NULL
      )
    )
  THEN RAISE(ABORT, 'subscription branch limit reached') END;
END;
