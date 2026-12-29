# SEC-LOGIN-01: include once in http context. Not a server/location config.
# An empty key is not accounted by nginx limit_req; use the actual peer
# address, never a client-supplied X-Forwarded-For value.
map "$request_method:$uri" $vinto_mvp_login_limit_key {
    default "";
    ~^POST:/api/auth/login/?$ $binary_remote_addr;
}
# Candidate budget; validate with shared-IP legitimate traffic before enforcement.
limit_req_zone $vinto_mvp_login_limit_key zone=vinto_mvp_login_ip:10m rate=30r/m;

# A separate access-log stream observes only login POSTs, independent of
# error_log severity. Use the same normalized method/URI contract.
map "$request_method:$uri" $vinto_mvp_login_observe {
    default 0;
    ~^POST:/api/auth/login/?$ 1;
}
# Minimal fields; no query strings, bodies, cookies, headers or usernames.
# Keep the peer address only in the restricted local observation log.
log_format vinto_mvp_login escape=json
    '{"ip":"$remote_addr","time":"$time_iso8601","epoch":"$msec",'
    '"method":"$request_method","uri":"$uri","status":"$status",'
    '"limit":"$limit_req_status"}';
