# Local Playback Contract

The toolbar offers the bundled guide only on the top-level page at `http://127.0.0.1:4173/`. Starting the guide injects the packaged script into the active tab. The script independently verifies the origin and pathname before inspecting page contents. The page fixture defines ordinary buttons labelled **New request** and **Submit request**. Only trusted clicks on the unique eligible control for the current step advance the guide. Closing the overlay, pressing Escape, or leaving the fixture ends the run.

The Operations workbench at `http://127.0.0.1:4173/workbench` offers Purchasing, Travel, and IT access guides on the same page. Each guide identifies the intended section as well as the native button label. Identical labels in other sections never advance the active guide. Multiple eligible controls in the selected section leave the step unavailable. Review and submit must succeed in the selected section before the guide advances.

**Preview guide** reads the same packaged step sequence as **Start guide** and displays it in the extension popup using bundled sample values. It does not inject a player or issue a message to the active tab. The simulated controls are illustrative and cannot submit anything.
