# Export otázek pro Potapěče g02

Exportér stáhne otázky z kurzu ve StudyEngine nebo CourseKitu do souboru JSON. Ten pak načteš v [Potapěči pro Tampermonkey na GitHub Gistu](https://gist.github.com/radekboukal/5a33d257bc0a5f06bf69d2f386077bac).

## Co potřebuješ

Pokud máš klon repozitáře, příkazy spouštěj přímo z jeho kořenové složky. Pro běžný export stačí přibalený modul Plus4U a Node.js se standardní knihovnou. Nemusíš instalovat balíčky přes npm. Pouze alternativní přihlášení přes `--devkit-root` vyžaduje samostatný projekt s `uu_appg01_devkit-common`.

Rozbal celý ZIP do jedné složky. Soubory `export-coursekitg02-dataset.mjs` a `plus4u-login.mjs` ponech vedle sebe. Potřebuješ Node.js 22.18 nebo novější. Verzi ověříš příkazem `node --version`.

V příkazu pro svůj systém nahraď ukázkovou adresu odkazem na kurz. **Ponech kolem celé adresy rovné apostrofy** (`'…'`). Pokud už ve složce existuje `kurz.json`, zvol jiný název výstupu.

## Windows (PowerShell)

V Průzkumníku otevři rozbalenou složku, do adresního řádku napiš `powershell` a stiskni Enter. Spusť celý příkaz na jednom řádku.

```powershell
node .\export-coursekitg02-dataset.mjs 'https://uuapp.plus4u.net/uu-studyengine-maing01/517ae27fd83b3c3341b529c3d615fc1b/course/dashboard?oid=6aabf6eae97c7f83ca6b71c1' --plus4u-login .\plus4u-login.mjs --out .\kurz.json
```

## macOS (Terminál, zsh)

Otevři Terminál, napiš `cd` a mezeru, přetáhni rozbalenou složku z Finderu do okna Terminálu a stiskni Enter. Pak spusť celý příkaz na jednom řádku.

```zsh
node ./export-coursekitg02-dataset.mjs 'https://uuapp.plus4u.net/uu-studyengine-maing01/517ae27fd83b3c3341b529c3d615fc1b/course/dashboard?oid=6aabf6eae97c7f83ca6b71c1' --plus4u-login ./plus4u-login.mjs --out ./kurz.json
```

Pokud se objeví `zsh: no matches found` s adresou kurzu, zkontroluj apostrofy kolem adresy. Bez nich zsh vyhodnotí `?` jako zástupný znak pro hledání souborů a `&` může příkaz rozdělit.

## Přihlášení a výsledek exportu

Přihlašovací modul od verze 1.0.3 kombinuje výchozí certifikační autority Node.js se systémovými a případnými dodatečnými autoritami. Na Macu začni bez ručního exportu certifikátů a bez úprav `~/.zshrc`. Pokud se chyba `unable to get local issuer certificate` opakuje, zkontroluj verzi modulu příkazem `node plus4u-login.mjs --version` a požádej správce sítě o prověření certifikačního řetězce serveru nebo proxy.

Exportér využije uloženou relaci Plus4U nebo otevře prohlížeč pro přihlášení. Účet musí mít přístup k úplným otázkám dané větve. Po úspěšném exportu najdeš `kurz.json` v rozbalené složce. Další způsoby přihlášení uvádí `node export-coursekitg02-dataset.mjs --help`.

- **StudyEngine g01** přijímá odkazy na dashboard i lekci s parametrem `oid`. Exportér zjistí CourseKit a větev ze studijního materiálu. Odkaz na lekci neomezuje export na jedinou lekci.
- **CourseKit g02** přijímá přímo adresu kurzu s `bid` nebo adresu větve jako `https://uuapp.plus4u.net/uu-coursekit-maing02/361bbe11e058e3b607825c721282f5b6/branch?id=6a91590b937fa7223f1e2521`. Bez určení větve se použije hlavní větev.

Pokud účet smí vypsat celou větev, exportér stáhne všechny její otázky. Při chybě `notAuthorizedToListWithoutOidList` získá ID otázek z dostupných lekcí a načte jejich aktuální znění po dávkách. Tento režim poznáš podle `source.scope = "lessons"`. Nezahrnuje otázky mimo dostupné lekce. Pokud některá požadovaná otázka chybí, soubor se neuloží.

Bez `--out` se soubor pojmenuje podle AWID kurzu a ID větve. Existující soubory se nepřepisují. JSON obsahuje zdroj a seznam otázek včetně odpovědí. Obrázky se načítají online.

## Instalace a aktualizace Potapěče

V prohlížeči s Tampermonkey otevři adresu z řádku `@downloadURL` v souboru **potapec-coursekitg02.user.js** a potvrď instalaci nebo přepsání starší verze. Po obnovení stránky kurzu zkontroluj verzi v liště. Přes **?** vpravo nahoře vyber JSON. Původní **potapec-multilang.user.js** používá formát g01.

Od verze 1.3.2 odkazují `@updateURL` a `@downloadURL` na stejný soubor v GitHub Gistu. V Tampermonkey ponech zapnutou kontrolu aktualizací. Pro další vydání zvyš `@version` i konstantu `VERSION` a nahraď soubor ve stejném Gistu pod stejným názvem. Lokální úpravy se na GitHub samy nenahrávají. Gist může číst kdokoli s odkazem, proto do něj vkládej pouze userscript.

Verzi spuštěného skriptu najdeš vlevo ve spodní liště. Označ myší jednoznačnou část zadání. Po uvolnění tlačítka myši skript při zapnuté automatice předvybere odpovědi **i se skrytou lištou nebo celým rozhraním**. Výběr zkontroluj a odešli ručně.

- **Ctrl+F7** skryje celé rozhraní včetně **?**. Dalším stiskem ho obnovíš podle původního nastavení lišty.
- **Ctrl+F8** zapne nebo vypne automatické předvyplňování. Stejnou volbu najdeš pod **?** jako **Předvybrat po označení zadání myší**. Při vypnuté automatice můžeš dál používat tlačítko **Předvybrat**.
- **Středník** nebo **prostřední tlačítko myši** přepíná jen spodní lištu. Při skrytém rozhraní tyto zkratky nereagují.

Nastavení se zachová i po obnovení stránky.

Skript podporuje textové volby, dlaždice, obrázky s rozpoznatelným ID souboru, spojování skupin, řazení, ano/ne a doplňování mezer (T01–T09). U doplňovaček počká na nabídku pro každou mezeru a ověří vložený text. Pokud další nabídku nerozpozná, zastaví se a předchozí volby zůstanou vyplněné. Výběr vždy zkontroluj a odešli ručně.

U řazení T07 skript po každém kliknutí ověří pořadí v cílovém seznamu. Pokud už jsi vložil první kroky ve správném pořadí, naváže na ně. Při jiném pořadí nebo nejednoznačné nabídce se zastaví. Odeslání zůstává ruční.

U T06 označ zadání před prvním spojením. Skript přiřadí položky podle textu v číslovaných skupinách nebo ve společné nabídce. Po každé dvojici či trojici ověří spojení ve výsledcích. Pokud nabídka není kompletní nebo položky nelze jednoznačně rozlišit, použij nápovědu v liště.

## Testy pro vývojáře

Testovací soubory jsou jen ve zdrojovém projektu. Lokální testy bez přihlášení spustíš příkazem `node --test --test-isolation=none export-coursekitg02-dataset.test.mjs plus4u-login-ca.test.mjs`. Předvýběr otestuješ otevřením `test-preselect.html` v prohlížeči.
