package com.lares.notifications

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class NotificationActionsTest {
  private fun ids(json: String) = NotificationActions.buttons(JSONObject(json)).map { it.id }

  @Test
  fun offersOnlyWhatTheServerPicked() {
    assertEquals(listOf("lares.reply", "lares.read"), ids("""{"category":"lares.message"}"""))
    assertEquals(listOf("lares.allow", "lares.deny"), ids("""{"category":"lares.approval"}"""))
    assertEquals(listOf("lares.review"), ids("""{"category":"lares.review"}"""))
    assertEquals(
      listOf("lares.choice.0", "lares.choice.1"),
      ids("""{"category":"lares.question","choices":[{"id":"a","label":"A"},{"id":"b","label":"B"}]}"""),
    )
    // An older server names no set, so there are no buttons.
    assertEquals(emptyList<String>(), ids("{}"))
  }
}
