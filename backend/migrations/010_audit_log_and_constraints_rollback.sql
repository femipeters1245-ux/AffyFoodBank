-- backend/migrations/010_audit_log_and_constraints_rollback.sql
DROP INDEX IF EXISTS "uq_adp_earning_order";
DROP INDEX IF EXISTS "uq_adp_one_active_per_user";
DROP INDEX IF EXISTS "idx_audit_log_action";
DROP INDEX IF EXISTS "idx_audit_log_entity";
DROP INDEX IF EXISTS "idx_audit_log_created_at";
DROP TABLE IF EXISTS "AuditLog";
