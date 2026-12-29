# SEC-LOGIN-01: include once in http context. Not a server/location config.
# An empty key is not accounted by nginx limit_req; use the actual peer
# address, never a client-supplied X-Forwarded-For value.
map "$request_method:$uri" $vinto_mvp_login_limit_key {
    default "";
    ~^POST:/api/auth/login/?$ $binary_remote_addr;
}
# Candidate budget; validate with shared-IP legitimate traffic before enforcement.
limit_req_zone $vinto_mvp_login_limit_key zone=vinto_mvp_login_ip:10m rate=30r/m;
