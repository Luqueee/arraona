#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ ${1:-} == garage ]]; then
  exec ssh -NT -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 \
    -L 127.0.0.1:4187:/srv/arraona/private-garage/socket/web.sock websites
fi

# Only the two authorized models below are published. Never sync the whole mods directory.
root=/srv/arraona
client=apps/web/build/client
expected=$(ssh websites 'sha256sum /srv/arraona/public/index.html' | cut -d' ' -f1)
[[ $expected =~ ^[0-9a-f]{64}$ ]]
bun run engines
bun run check
# Keep the client and its furniture geometry in sync without replacing shared models.
asset_url() {
  local hash
  hash=$(shasum -a 256 "public/$1" | cut -c1-16)
  printf '/assets/%s-%s.%s' "$(basename "${1%.*}")" "$hash" "${1##*.}"
}
VITE_FURNITURE_URL=$(asset_url models/props_furniture.glb)
VITE_PIECES_URL=$(asset_url models/props_pieces.glb)
VITE_FURNITURE_COLOR_URL=$(asset_url textures/props/furniture_color.webp)
export VITE_FURNITURE_URL VITE_PIECES_URL VITE_FURNITURE_COLOR_URL
bun run geometry:build
bun run build
cp "$client/models/props_furniture.glb" "$client$VITE_FURNITURE_URL"
cp "$client/models/props_pieces.glb" "$client$VITE_PIECES_URL"
cp "$client/textures/props/furniture_color.webp" "$client$VITE_FURNITURE_COLOR_URL"
files=(cars.json performance.json toyota-{sera,corolla-bz}/{car.kn5,car.kn5.json,distant.kn5,side.webp} toyota-corolla-bz/shadow.kn5)
for file in "${files[@]}"; do test -s "mods/$file" || { echo "Missing mods/$file" >&2; exit 1; }; done
bun -e 'import cars from "./mods/cars.json";
  import performance from "./mods/performance.json";
  const allowed = "toyota-corolla-bz,toyota-sera";
  if (cars.map(car => car.id).sort().join(",") !== allowed || Object.keys(performance).sort().join(",") !== allowed)
    throw new Error("Deployment requires exactly the two authorized Toyota entries");'
stage=$(ssh websites mktemp -d "$root/client-XXXXXXXX")
[[ $stage =~ ^/srv/arraona/client-[a-zA-Z0-9]{8}$ ]]
echo "Staging in $stage"
(
  cd "$client"
  rsync -rc --chmod=Du=rwx,Dgo=rx,Fu=rw,Fgo=r --link-dest="$root/public" assets geometry index.html "websites:$stage/"
  shasum -a 256 index.html assets/* geometry/*.wasm | ssh websites cd "$stage" '&& sha256sum --quiet -c -'
  rsync -rcR --chmod=Du=rwx,Dgo=rx,Fu=rw,Fgo=r race-cars/{cars.json,performance.json} race-cars/*/preview.webp "websites:$stage/"
)
(
  cd mods
  rsync -rcR --chmod=Du=rwx,Dgo=rx,Fu=rw,Fgo=r --link-dest="$root/mods" "${files[@]}" "websites:$stage/mods/"
  shasum -a 256 "${files[@]}" | ssh websites cd "$stage/mods" '&& sha256sum --quiet -c -'
)

ssh websites bash -se -- "$stage" "$expected" <<'REMOTE'
set -euo pipefail
cd /srv/arraona
stage=$1
exec 9>.deploy.lock
flock -n 9
echo "$2  public/index.html" | sha256sum -c -
cp -p public/index.html "$stage/previous.html"
compose() { docker compose -f private-garage/compose.yaml up -d --force-recreate --wait garage; }
rollback() {
  trap - ERR
  mv "$stage/previous.html" public/index.html
  if [[ ! -d $stage/catalog && -d public/mods ]]; then mv public/mods "$stage/failed-catalog"; fi
  if [[ -d $stage/previous-catalog ]]; then mv "$stage/previous-catalog" public/mods; fi
  if [[ -d $stage/previous-mods ]]; then
    if [[ -d mods ]]; then mv mods "$stage/failed-mods"; fi
    mv "$stage/previous-mods" mods
    compose
  fi
  echo "Deployment failed; restored previous version" >&2
  exit 1
}
rsync -rc "$stage/assets/" public/assets/
rsync -rc "$stage/geometry/" public/geometry/
rsync -rc "$stage/race-cars/" public/race-cars/
mkdir -m 755 "$stage/catalog"
cp -al "$stage/mods/"* "$stage/catalog/"
trap rollback ERR
if ! diff -qr mods "$stage/mods" >/dev/null; then
  chmod 700 "$stage/mods"
  mv mods "$stage/previous-mods"
  mv "$stage/mods" mods
  # Rebind the catalog file and model directories after the swap.
  compose
fi
if [[ -d public/mods ]]; then mv public/mods "$stage/previous-catalog"; fi
mv "$stage/catalog" public/mods
cp "$stage/index.html" "$stage/next.html"
mv "$stage/next.html" public/index.html
curl -fsS --max-time 10 http://127.0.0.1:8080/ | cmp - "$stage/index.html"
curl -fsS --max-time 10 http://127.0.0.1:8080/mods/cars.json | cmp - mods/cars.json
curl -fsS --retry 4 --retry-all-errors --unix-socket private-garage/socket/web.sock http://localhost/mods/cars.json | cmp - mods/cars.json
trap - ERR
echo "Deployed. Previous page: $stage/previous.html"
REMOTE
curl -fsSL --max-time 20 https://arraona.luqueee.dev/ | cmp - "$client/index.html"
curl -fsSL --max-time 20 https://arraona.luqueee.dev/mods/cars.json | cmp - mods/cars.json
