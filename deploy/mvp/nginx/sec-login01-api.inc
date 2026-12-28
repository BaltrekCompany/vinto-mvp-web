# SEC-LOGIN-01: include only inside the EXISTING VINTO MVP /api/ proxy location.
# The map gives every other method/path an empty key.
# Observe first: switching dry_run off requires explicit operational approval.
limit_req zone=vinto_mvp_login_ip burst=20 nodelay;
limit_req_status 429;
limit_req_log_level notice;
limit_req_dry_run on;
