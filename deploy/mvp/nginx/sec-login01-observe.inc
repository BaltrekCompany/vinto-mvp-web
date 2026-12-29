# SEC-LOGIN-01B: include only in VINTO MVP HTTPS server, or the effective
# API location if it owns the access logging. Never in global http or other
# vhosts. IMPORTANT: explicitly retain all effective existing access_log
# directives at this level (including inherited ones); Nginx otherwise stops
# inheriting them when a new access_log is added.
access_log /var/log/nginx/vinto-mvp-login-observe.log vinto_mvp_login if=$vinto_mvp_login_observe;
