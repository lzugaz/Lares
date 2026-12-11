package com.lares.pdfview

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** A PDF drawn with the system PdfRenderer; Android's WebView cannot show one. */
class LaresPdfViewModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("LaresPdfView")

    View(LaresPdfView::class) {
      Events("onLoadError")
      Prop("uri") { view: LaresPdfView, uri: String -> view.load(uri) }
      OnViewDestroys { view: LaresPdfView -> view.release() }
    }
  }
}
