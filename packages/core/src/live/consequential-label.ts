/**
 * Labels of buttons and menu items that send, buy, delete, sign or remove something, in the
 * languages people most often use. A match always asks the person; no match proves nothing, so
 * anything else is still judged. Labels only: "delete" inside a document is not a control.
 *
 * Adapted from an MIT-licensed safety table; see NOTICE.
 */
const CONSEQUENTIAL = [
  // send
  "send|senden|absenden|envoyer|enviar|invia|inviare|verzenden|versturen|отправить|送信|发送|傳送|보내기|전송|भेजें|भेजना",
  // submit
  "submit|einreichen|übermitteln|soumettre|valider|indienen|提交|提出|제출|जमा करें",
  // post
  "post|publish|tweet|share now|go live|veröffentlichen|posten|publier|publicar|pubblica|pubblicare|publiceren|plaatsen|опубликовать|投稿|公開する|发布|發佈|게시|प्रकाशित करें",
  // delete
  "delete|remove|löschen|entfernen|supprimer|eliminar|borrar|excluir|remover|elimina|cancella|verwijderen|удалить|削除|删除|刪除|삭제|हटाएं|हटाएँ|मिटाएं",
  // trash
  "trash|move to bin|in den papierkorb|mettre à la corbeille|mover a la papelera|mover para a lixeira|sposta nel cestino|verplaats naar prullenbak|ゴミ箱に入れる|移到废纸篓",
  // erase
  "erase|wipe|empty bin|empty recycle bin|factory reset|reset all settings|format disk|format drive|format volume|papierkorb entleeren|vider la corbeille|effacer|vaciar papelera|vaciar la papelera|esvaziar lixeira|svuota cestino|prullenbak legen|очистить корзину|ゴミ箱を空にする|清倒废纸篓|휴지통 비우기",
  // discard
  "discard|don't save|do not save|verwerfen|nicht sichern|nicht speichern|ne pas enregistrer|no guardar|não salvar|non salvare|niet bewaren|не сохранять|保存しない|不存储|不保存",
  // purchase
  "buy|pay|purchase|checkout|check out|place order|place your order|order now|complete order|kaufen|bezahlen|zahlungspflichtig bestellen|kasse|acheter|payer|commander|passer la commande|comprar|pagar|realizar pedido|finalizar compra|acquista|paga|kopen|betalen|afrekenen|купить|оплатить|оформить заказ|購入|支払う|注文を確定|购买|支付|구매|결제|주문하기|खरीदें|भुगतान करें",
  // transfer
  "transfer|wire money|überweisen|überweisung|virement|transferir|transferencia|bonifico|overmaken|перевести|振込|送金|转账|이체|송금",
  // confirm payment
  "confirm payment|confirm order|zahlung bestätigen|kauf bestätigen|confirmer le paiement|confirmar pago|confirmar pagamento|conferma pagamento|betaling bevestigen|подтвердить оплату|支払いを確定",
  // sign approve
  "approve|authorize|authorise|sign document|sign contract|e-sign|adopt and sign|genehmigen|freigeben|autorisieren|unterschreiben|approuver|autoriser|signer|aprobar|autorizar|firmar|aprovar|assinar|approva|autorizza|firma|goedkeuren|ondertekenen|одобрить|подписать|承認|署名|批准|签署|승인|서명",
  // uninstall
  "uninstall|deinstallieren|désinstaller|desinstalar|disinstalla|verwijder app|アンインストール|卸载|제거",
  // sign out everywhere
  "sign out of all|sign out everywhere|log out of all|log out everywhere|revoke all sessions|end all sessions|überall abmelden|von allen geräten abmelden|se déconnecter de tous les appareils|cerrar sesión en todos los dispositivos|すべてのデバイスからログアウト|退出所有设备",
]
  .join("|")
  .split("|");

/** Scripts written without spaces between words, where a phrase counts anywhere in a label. */
const UNSPACED = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;

const PATTERNS = CONSEQUENTIAL.map((phrase) =>
  UNSPACED.test(phrase)
    ? new RegExp(phrase, "u")
    : new RegExp(
        `(?<![\\p{L}\\p{M}\\p{N}])${phrase.replaceAll(" ", "\\s+")}(?![\\p{L}\\p{M}\\p{N}])`,
        "u",
      ),
);

export function isConsequentialLabel(label: string): boolean {
  const text = label.normalize("NFKC").toLowerCase().replaceAll("\u2019", "'");
  return PATTERNS.some((pattern) => pattern.test(text));
}
