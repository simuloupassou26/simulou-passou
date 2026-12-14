-- Install only after importing existing records, preventing duplicate purchase messages during import.

begin;

CREATE TRIGGER sp_queue_purchase_mail AFTER UPDATE OF status ON simulou_passou_private.orders FOR EACH ROW EXECUTE FUNCTION simulou_passou_private.queue_purchase_mail();

CREATE TRIGGER sp_set_annual_access BEFORE INSERT OR UPDATE OF status ON simulou_passou_private.orders FOR EACH ROW EXECUTE FUNCTION simulou_passou_private.sp_set_annual_access();

commit;

