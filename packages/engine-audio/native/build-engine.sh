#!/bin/sh
# Run with Zig 0.16 via the package's build:wasm script.
set -eu
cd "$(dirname "$0")/.."
cache=../../data/cache/engine-core
mkdir -p "$cache"
fetch() {
    archive="$cache/$1.tar.gz"
    if [ ! -f "$archive" ]; then
        curl -fsSL "https://codeload.github.com/$2/tar.gz/$3" -o "$archive.part"
        mv "$archive.part" "$archive"
    fi
    echo "$4  $archive" | shasum -a 256 -c -
    mkdir -p "$5"
    tar -xzf "$archive" -C "$5" --strip-components=1
}
core="$cache/open-engine-sim"
solver="$core/dependencies/submodules/simple-2d-constraint-solver"
fetch engine carlesonielfa/open-engine-sim 1e226ee7bfbeb1d5012c7696aee82a57355df281 \
    488003746995109543965d90a255ea096ef8d72caf8c369ccad2ac600675e394 "$core"
fetch solver ange-yaghi/simple-2d-constraint-solver e009f4ff1c9c4c5874e865e893cdb62e208fb2b3 \
    4ff2aaa07c76e0cfb040219c56d6b90a154e5a79a30ccba9cb58066aeaf91365 "$solver"
# Drive the chamber's cycle history from the externally positioned crank. Feed
# compressed air upstream of the throttle, leaving the idle fuel circuit alone.
sed -e '/#include "..\/include\/engine.h"/d' \
    -e 's/m_engine->getOutputCrankshaft()->getCycleAngle()/crank.getCycleAngle()/' \
    "$core/src/combustion_chamber.cpp" > "$core/src/driven-chamber.cpp"
sed 's/m_atmosphere.reset(units::pressure(1.0, units::atm), units::celcius(25.0), fuelAirMix)/m_atmosphere.reset(inletPressure, inletTemperature, fuelAirMix)/' \
    "$core/src/intake.cpp" > "$core/src/boosted-intake.cpp"
{
    echo 'static const char notices[] = R"MIT('
    cat "$core/LICENSE" "$solver/LICENSE"
    echo ')MIT";'
} > "$core/notices.h"
zig c++ -target wasm32-wasi -mexec-model=reactor -std=c++20 -O3 -DNDEBUG \
    -fno-exceptions -fno-rtti -D__forceinline=inline -iquote "$core" -iquote "$solver" \
    -Wl,-z,stack-size=131072 -Wl,--strip-all -Wl,--export-memory native/engine-sim.cpp \
    -o src/playback/engine-sim.wasm
