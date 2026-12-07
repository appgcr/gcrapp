"""
LIC Housing Finance Ltd (LIC HFL): fill-in templates from the lender's own report formats (lichfl_source/*.docx).

Run:  python3 make_templates.py lichfl [open_site|…]
LIC's forms are called PVR-1 … PVR-5:
  PVR-4  open site (purchase of a residential plot)          → open_site
  (PVR-1 + PVR-3 house, PVR-2 apartment, PVR-5 work progress — added one by one)
Only the sample values are swapped for {{tags}}; LIC's layout, fonts and fixed wording stay as in the lender's file.
The samples are real customer reports: they stay in lichfl_source/ (kept out of git) and no customer text or photo
is left in a template (drop_unused_images + every value below becomes a tag).
"""
from docx_tools import set_para_text, para_text
from make_templates import T, span, mark_images
from docx_tools import set_cell


def cell(table, r, k, *tags):
    """The k-th VISIBLE cell of row r (merged cells count once — LIC's tables merge a lot), filled with tags
    ('=text' puts plain text)."""
    seen = []
    for c in table.rows[r].cells:
        if not seen or c._tc is not seen[-1]._tc:
            seen.append(c)
    set_cell(seen[k], *[T(t) if t and not t.startswith('=') else (t[1:] if t else '') for t in tags])
from make_templates_karnataka import signature_before


def _para(doc, i, must_contain):
    """The sample paragraph at index i — checked, so a different sample file fails loudly instead of silently."""
    p = doc.paragraphs[i]
    if must_contain not in para_text(p):
        raise ValueError(f'paragraph {i} should contain {must_contain!r}: {para_text(p)[:80]!r}')
    return p


def letterhead(doc, file_no):
    """Our own letterhead: the LIC file number in the series L<yy><mm><nnn>; the engineer initials are done by
    make_templates.engineer_initials."""
    span(doc, 'Indian Institution of Valuers', file_no, 'fileNo')


# --------------------------------------------------------------------------- PVR-4 OPEN SITE
def open_site(doc):
    letterhead(doc, 'L2611003')
    span(doc, 'AREA OFFICE', 'KADAPA', 'licOfficeUpper')
    span(doc, 'Purpose :', 'PURCHASE OF RESIDENTIAL PLOT', 'purposeText')

    head, t1, t2 = doc.tables[0], doc.tables[1], doc.tables[2]
    cell(head, 0, 1, 'lenderFileNo')          # LIC's own file / application reference
    cell(head, 3, 1, 'inspectionDate')         # valuer name + code stay (the valuer's own)

    cell(t1, 0, 2, 'applicationNo')
    cell(t1, 1, 2, 'customerLine1', 'customerLine2')
    cell(t1, 2, 2, 'vendorLine1', 'vendorLine2', 'vendorLine3')
    cell(t1, 3, 2, 'documentsLine1', 'documentsLine2')
    cell(t1, 5, 2, 'plotSurveyLine')
    cell(t1, 6, 2, 'villageField')
    cell(t1, 7, 2, 'wardLine')
    cell(t1, 8, 2, 'localBodyLine')
    cell(t1, 9, 2, 'landmark')
    for r, side in ((11, 'North'), (12, 'South'), (13, 'East'), (14, 'West')):
        cell(t1, r, 2, f'bdDeed{side}')
        cell(t1, r, 3, f'dimDeed{side}')
    cell(t1, 15, 2, 'extentDeedLine')

    for r, side in ((1, 'North'), (2, 'South'), (3, 'East'), (4, 'West')):
        cell(t2, r, 2, f'bdActual{side}')
        cell(t2, r, 3, f'dimActual{side}')
    cell(t2, 5, 2, 'extentActualLine')
    cell(t2, 6, 2, 'extentConsidered1', 'extentConsidered2', 'extentConsidered3')
    simple = {7: 'sketchVerified', 8: 'surveyLine', 9: 'villageField', 10: 'characterOfLocation', 11: 'layoutAuthority',
              12: 'layoutNo', 13: 'development', 14: 'amenities', 15: 'plotLevel', 16: 'plotShape', 17: 'demarcated',
              18: 'otherFinancierBoard', 19: 'roadWidth', 20: 'cornerPlot', 21: 'negatives', 22: 'favourable',
              23: 'marketability', 24: 'clearAccess', 25: 'areaSqftLine', 30: 'plusMinus', 31: 'sourceOfMV',
              32: 'otherRemarks'}
    for r, tag in simple.items():
        cell(t2, r, 2, tag)
    for c, tag in ((1, 'valuedSqydLine'), (2, 'rateSqydLine'), (3, 'landValueRs'), (4, 'guideRateLine'), (5, 'guideValueRs')):
        cell(t2, 27, c, tag)
    cell(t2, 28, 2, 'mortgageValueRs')
    cell(t2, 29, 2, 'realizableRs')

    span(doc, 'personally inspected', '09-11-2026', 'inspectionDate')
    span(doc, 'Station', 'KADAPA', 'placeUpper')
    span(doc, 'Date       :', '10-11-2026', 'reportDate')

    # Photo pages: 4 site photos after the first heading, the Google map after the second (same heading text)
    mark_images(doc, 'Photograph & Location', 'photo', stop_text='Photograph & Location')
    first = _para(doc, 65, 'Photograph & Location')
    set_para_text(first, 'Photograph & Location of the property,  belongs to    ' + T('ownerNameLine'))   # no longer the anchor
    mark_images(doc, '  Photograph & Location', 'map')
    for i, must in ((66, 'S/o'), (76, 'S/o')):
        p = _para(doc, i, must)
        set_para_text(p, ' ' * 47 + T('ownerRelLine'))
    second = _para(doc, 75, 'Photograph & Location')
    set_para_text(second, '  Photograph & Location of the property,  belongs to    ' + T('ownerNameLine'))
    for i in (67, 77, 97):
        set_para_text(_para(doc, i, 'Survey No'), ' ' * 24 + T('propertyAddressLine'))

    # Justification letter to LIC's Business Manager
    set_para_text(_para(doc, 90, 'Kadapa'), T('licOffice') + '.')
    set_para_text(_para(doc, 94, 'Justification'), ' ' * 46 + 'Justification/ Clarification regarding  Special Marketability value  of  '
                  + T('ownerNameLine') + '  ' + T('ownerRelLine'))
    set_para_text(_para(doc, 100, 'applicant property'), ' ' * 53 + T('justificationText'))
    signature_before(doc, 'SIGNATURE OF THE VALUER')   # last: it adds a paragraph (shifts the numbers above)


FORMATS = {'open_site': open_site}
