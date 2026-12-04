-- What someone agreed to at sign-up is evidence. Nothing may rewrite it later.
CREATE FUNCTION _courtly_protect_user_acceptance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Signup acceptance evidence is immutable';
END;
$$;
CREATE TRIGGER "User_acceptance_immutable" BEFORE UPDATE OF
  "ageConfirmedAt", "termsAcceptedVersion", "termsAcceptedAt", "privacyNoticeAcceptedVersion", "privacyNoticeAcceptedAt", "signupPolicySetHash"
  ON "User" FOR EACH ROW
  WHEN (ROW(OLD."ageConfirmedAt", OLD."termsAcceptedVersion", OLD."termsAcceptedAt", OLD."privacyNoticeAcceptedVersion", OLD."privacyNoticeAcceptedAt", OLD."signupPolicySetHash")
    IS DISTINCT FROM ROW(NEW."ageConfirmedAt", NEW."termsAcceptedVersion", NEW."termsAcceptedAt", NEW."privacyNoticeAcceptedVersion", NEW."privacyNoticeAcceptedAt", NEW."signupPolicySetHash"))
  EXECUTE FUNCTION _courtly_protect_user_acceptance();
