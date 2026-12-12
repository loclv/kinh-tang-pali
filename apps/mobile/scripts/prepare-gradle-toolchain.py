from pathlib import Path
import re
import sys


settings = Path(__file__).parents[1] / "node_modules/@react-native/gradle-plugin/settings.gradle.kts"
if not settings.is_file():
    sys.exit(f"React Native Gradle settings file is missing: {settings}")

source = settings.read_text(encoding="utf-8")
plugin = re.compile(
    r'^plugins \{ id\("org\.gradle\.toolchains\.foojay-resolver-convention"\)'
    r'\.version\("1\.0\.0"\) \}$',
    re.MULTILINE,
)
replacement = "// CI installs the required JDK 17 directly; no toolchain download resolver is needed."
plugins = plugin.findall(source)
replacements = source.count(replacement)
if len(plugins) == 1 and replacements == 0:
    source = plugin.sub(replacement, source)
    settings.write_text(source, encoding="utf-8")
elif len(plugins) != 0 or replacements != 1:
    sys.exit("Expected one unmodified Foojay resolver or one prior JDK 17 pin in React Native Gradle settings")
print("Using the preinstalled JDK 17 for the React Native Gradle plugin.")
