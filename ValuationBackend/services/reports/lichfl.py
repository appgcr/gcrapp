"""
LIC Housing Finance Ltd (LIC HFL) report builder — the lender's own forms (lichfl_source/, PVR-1 … PVR-5).

LIC's rules, read from the lender's samples:
  • File No in our letterhead = our own LIC series  L<yy><mm><nnn>  (GOURU/KDP/2026/11/0003 → L2611003)
  • PVR-4 open site: Market value = Sqyds valued × rate per Sqyd, cut to the rupee (142.90 × 35,123 = 50,19,076)
                     Acceptable mortgage value = market value; Realizable value = 95 % of it (→ 47,68,122)
                     Road widening is taken off the site area first (137.74 − 18.25 = 119.49 Sqmt = 142.90 Sqyds)
Every value can be typed by the engineer instead (propertyDetails.report.<tag> overrides the computed one).
"""
import os
import re

import apgb
import bob
from apgb import inr, num, apply_overrides

HERE = os.path.dirname(os.path.abspath(__file__))
SQYD_PER_SQM = 1.19599
SITE_PCT = (0.95, 0.85)   # realizable / distress share when Settings → Banks has none (LIC's form shows realizable only)


def lic_file_no(case, rep):
    """Our LIC series: L + yy + mm + the case's serial (3 digits) — or what the engineer typed."""
    if rep.get('licFileNo'):
        return rep['licFileNo']
    m = re.search(r'(\d{4})[/-](\d{1,2})[/-](\d+)\s*$', str(case.get('fileNumber') or ''))
    if not m:
        return str(case.get('fileNumber') or case.get('id') or '')
    yy, mm, serial = m.group(1)[2:], m.group(2).zfill(2), m.group(3)[-3:].zfill(3)
    return f'L{yy}{mm}{serial}'


def _dim(v):
    v = str(v or '').strip()
    return v if not v or re.search(r'[a-zA-Z’\'"]', v) else f'{v} m'


def people(case, rep, f):
    """Customer (the buyer / applicant) and vendor (the seller) lines. Gouru keeps the buyer as the case's customer or
    the applicant, and the seller as the office sheet's owner, the deed executant or a typed vendor name."""
    bob.owners(f, case, rep)
    pd = case.get('propertyDetails') or {}
    sh = pd.get('sheet') or {}
    pick = lambda *vs: next((str(v).strip() for v in vs if v not in (None, '') and str(v).strip()), '')
    buyer = pick(rep.get('applicantName'), sh.get('applicantName'), case.get('clientName'))
    buyer_rel = pick(rep.get('applicantRel'), rep.get('applicantRelation'), sh.get('applicantRelation'), case.get('clientFatherName'))
    seller = pick(rep.get('vendorName'), rep.get('ownerName'), sh.get('ownerName'), rep.get('deedExecutant'))
    seller_rel = pick(rep.get('vendorRel'), rep.get('ownerRelation'), rep.get('ownerRel'), sh.get('ownerRelation'))
    deal = pick(pd.get('dealType'), rep.get('dealType'), sh.get('dealType')).lower()
    purchase = deal == 'purchase' or bool(seller and seller.lower() != buyer.lower())
    name = lambda n, r: apgb.title_for(n, r) if n else '---'
    rel = lambda r: (bob.relation(r) or r or ' ') if r else ' '
    # Joint owners 2…6 typed on the case: this layout has one customer / owner block, so each one is added there
    # on its own line (every owner must appear in the report)
    co = []
    for i in range(2, 7):
        n = str(rep.get(f'owner{i}Name') or '').strip().rstrip(',')
        if n:
            r = str(rep.get(f'owner{i}Rel') or '').strip()
            co.append(f'{name(n, r)}, {bob.relation(r)}.' if r else f'{name(n, r)}.')
    with_co = lambda line: (line.strip() + '\n' + '\n'.join(co)).strip() if co else line        # "Name of Customer" block
    inline_co = lambda line: (line.strip().rstrip('.') + ''.join(f' and {c.rstrip(".")}' for c in co)).strip() if co else line  # "belongs to …" sentences
    f.update({
        'customerLine1': f'{name(buyer, buyer_rel)}  (Vendee)' if purchase else name(buyer, buyer_rel),
        'customerLine2': with_co(rel(buyer_rel)),
        'vendorLine1': '(Vendor’s)' if purchase else '---',
        'vendorLine2': f'  {name(seller, seller_rel)},' if purchase and seller else ' ',
        'vendorLine3': f' {rel(seller_rel)}.' if purchase and seller_rel else ' ',
        'ownerNameLine': f'{name(buyer, buyer_rel)}  (Vendee)' if purchase else name(buyer, buyer_rel),
        'ownerRelLine': inline_co(rel(buyer_rel)),
    })
    return purchase


def address_line(case, pd, rep, f, kind='Residential Property'):
    if rep.get('propertyAddressLine'):
        return rep['propertyAddressLine']
    parts = [f'{kind} In Survey No :  {f.get("surveyNo") or "---"}']
    if rep.get('wardNo') or pd.get('wardNo'):
        parts.append(f'Ward No: {rep.get("wardNo") or pd.get("wardNo")}')
    if pd.get('doorNo'):
        parts.append(f'Door No : {pd["doorNo"]}')
    addr = (case.get('address') or '').strip().rstrip('.')
    if addr:
        parts.append(addr)
    return ', '.join(parts) + '.'


# --------------------------------------------------------------------------- PVR-4 OPEN SITE
def build_open_site(case, temps, bank=None):
    pd = case.get('propertyDetails') or {}
    rep = pd.get('report') or {}
    f = apgb.common_fields(case, rep, {'district': 'Y.S.R', 'place': 'Kadapa'})
    purchase = people(case, rep, f)
    district = f['district']
    lb = rep.get('localBodyName') or 'Kadapa Municipal Corporation'
    village = rep.get('village') or pd.get('village') or '---'

    deed_yd = bob.sqyd_of(rep.get('extentDeedRaw') or pd.get('netExtent'))
    actual_yd = bob.sqyd_of(rep.get('extentActualRaw') or rep.get('netExtentPlanRaw')) or deed_yd
    road_sqm = num(rep.get('roadWideningSqm'))
    site_sqm = round(actual_yd / SQYD_PER_SQM, 2) if actual_yd else 0
    net_sqm = round(max(0.0, site_sqm - road_sqm), 2)
    yd = num(rep.get('valuedSqyd')) or round(net_sqm * SQYD_PER_SQM, 2)
    rate = num(rep.get('landRatePerSqyd')) or num(pd.get('landRate'))
    land = apgb.money(yd * rate)
    mortgage = num(rep.get('sayValue')) or land
    r_pct, _ = apgb.rates_for(case, 'openSite', *SITE_PCT)
    realizable = apgb.money(mortgage * r_pct)
    guide = num(rep.get('guidelineRatePerSqyd')) or num(pd.get('guidelineRate'))
    sqm_txt = lambda y: f'{y / SQYD_PER_SQM:.2f} Sqmt  (or) {y:.2f} Sqyds'

    deed_no, deed_date = pd.get('deedNo') or '', apgb.ddmmyyyy(pd.get('deedDate'))
    f.update({
        'fileNo': lic_file_no(case, rep),
        'engineerInitials': apgb.engineer_initials(case),
        'lenderFileNo': rep.get('lenderFileNo') or (case.get('requestDetails') or {}).get('loanAccountNo') or ' ',
        'applicationNo': rep.get('applicationNo') or ' ',
        'licOffice': rep.get('licOffice') or 'Kadapa', 'licOfficeUpper': (rep.get('licOffice') or 'Kadapa').upper(),
        'purposeText': rep.get('purposeText') or ('PURCHASE OF RESIDENTIAL PLOT' if purchase else 'RESIDENTIAL PLOT'),
        'documentsLine1': (f'Xerox Copy of Sale Deed No :- {deed_no}, Dt:- {deed_date}' if deed_no else 'Xerox Copy of Sale Deed'),
        'documentsLine2': 'Xerox Copy Of Sale Agreement' if purchase else ' ',
        'plotSurveyLine': f'Survey No :- {f.get("surveyNo") or "---"}' + (f' , Door No : {pd["doorNo"]}' if pd.get('doorNo') else ''),
        'surveyLine': f'Survey No :- {f.get("surveyNo") or "---"}',
        'villageField': f'{village} Village Field,',
        'wardLine': rep.get('wardLine') or (f'Ward No :- {rep.get("wardNo") or pd.get("wardNo")},' if (rep.get('wardNo') or pd.get('wardNo')) else '---'),
        'localBodyLine': f'{lb}, {district} (Dt).',
        'landmark': rep.get('nearBy') or rep.get('landmark') or '---',
        'extentDeedLine': sqm_txt(deed_yd) if deed_yd else '---',
        'extentActualLine': sqm_txt(actual_yd) if actual_yd else '---',
        'extentConsidered1': ' ' * 16 + f'Total Site Area : {site_sqm:.2f} Sqmt',
        'extentConsidered2': f' Left for Road Widening :   {road_sqm:.2f} Sqmt' if road_sqm else ' Left for Road Widening :   Nil',
        'extentConsidered3': ' ' * 18 + f'Net Site Area  : {net_sqm:.2f} Sqmt (or) {yd:.2f} Sqyds',
        'sketchVerified': 'Yes', 'characterOfLocation': 'Residential', 'layoutAuthority': rep.get('layoutAuthority') or 'NA',
        'layoutNo': rep.get('layoutNo') or ' ', 'development': 'Residential', 'amenities': 'Yes Available',
        'plotLevel': 'Level', 'plotShape': 'Rectangular', 'demarcated': 'Yes', 'otherFinancierBoard': 'No',
        'roadWidth': rep.get('roadWidth') or pd.get('roadWidth') or '---', 'cornerPlot': 'No (Intermittent Plot)',
        'negatives': 'Nil', 'favourable': rep.get('nearBy') or rep.get('landmark') or '---', 'marketability': 'Yes',
        'clearAccess': 'Yes',
        'areaSqftLine': f'{yd * 9:.2f} Sqft' if yd else '---',
        'valuedSqydLine': f'{yd:.2f} Sqyds' if yd else '---',
        'rateSqydLine': f'Rs {inr(rate)}/- Sqyd' if rate else '---',
        'landValueRs': f'Rs {inr(land)}/-' if land else '---',
        'guideRateLine': f'Rs {inr(guide)}/- Sqyd' if guide else '---',
        'guideValueRs': f'Rs {inr(apgb.money(yd * guide))}/-' if guide and yd else '---',
        'mortgageValueRs': f'Rs {inr(mortgage)}/-' if mortgage else '---',
        'realizableRs': f'Rs {inr(realizable)}/-' if realizable else '---',
        'plusMinus': rep.get('plusMinus') or 'Good Developing Area',
        'sourceOfMV': rep.get('sourceOfMV') or rep.get('nearBy') or 'Local Enquiry',
        'otherRemarks': 'Nil',
    })
    for side in ('North', 'South', 'East', 'West'):
        f[f'bdDeed{side}'] = rep.get(f'bdDeed{side}') or (pd.get('boundaries') or {}).get(side.lower()) or '---'
        f[f'bdActual{side}'] = rep.get(f'bdActual{side}') or f[f'bdDeed{side}']
        f[f'dimDeed{side}'] = _dim(rep.get(f'dimDeed{side}')) or '---'
        f[f'dimActual{side}'] = _dim(rep.get(f'dimActual{side}')) or f[f'dimDeed{side}']
    f['propertyAddressLine'] = address_line(case, pd, rep, f)
    f['justificationText'] = rep.get('justificationText') or (
        f'The above said applicant property is near {f["landmark"]} and it is a good Residential Area having all civic '
        'amenities, hence the rate adopted is higher than the present Guide Line value, Justified.')
    images = apgb.geo_and_photos(case, rep, f, temps, 4)
    apply_overrides(f, rep)
    for k in [k for k in f if k.startswith('dimDeed') or k.startswith('dimActual')]:
        f[k] = _dim(f[k]) or '---'   # LIC writes '15.85  m' — typed lengths get their unit too
    return {'fields': f, 'rows': {}, 'images': images}


BUILDERS = {'open_site': build_open_site}
TEMPLATES = {name: f'lichfl_{name}.docx' for name in BUILDERS}
format_for = apgb.format_for


def build(case, out_path):
    fmt = format_for(case)
    if fmt not in BUILDERS:
        raise NotImplementedError(f'LIC HFL {fmt} format not built yet')
    temps = []
    job = BUILDERS[fmt](case, temps)
    job['template'] = os.path.join(HERE, 'templates', TEMPLATES[fmt])
    job['out'] = out_path
    return job, temps
