cd "$(dirname "$0")/.."
for f in "slideshow/ececapstonespring2012.pptx" "effectOrder.pptx" "Text_withEffects_200chars.pptx" "AutoShapes_2D_Shadow (Offset, Diagonal).pptx" "AutoShapes_2D_Reflection (full).pptx" "21_gradient echo.pptx" "GradientStyleExample.pptx" "ArtisticEffectSample.pptx" "slide_gradient.pptx"; do
  for v in "-old" ""; do echo "$f$v $(timeout 60 node test/tmp-paint-app$v.browser.ts .docx .xlsx "$f" 2>&1 | grep "first slide\|slides: a letter\|problem\|failed" | cut -c1-200 | tr '\n' ' ')"; done
done
