from teachess.engine import scoring


def test_game_rating_matches_the_reviews_it_was_fitted_to():
    # Accuracy, rating, result and the figure Chess.com gave, rounded to 50.
    for accuracy, rating, score, shown in (
        (96.7, 1056, 1.0, 1850),
        (87.8, 1043, 0.0, 1200),
        (78.9, 1039, 1.0, 1500),
        (69.2, 1020, 0.0, 1000),
    ):
        value = scoring.game_rating(accuracy, rating, 30, score)
        assert value is not None and abs(value - shown) <= 50


def test_winning_does_not_hide_a_terrible_game():
    # 7 blunders at 46.6 % and a win: Chessigma gave 250 to the winner and 100 to the loser.
    assert scoring.game_rating(46.6, 1044, 30, 1.0) == 250
    assert scoring.game_rating(33.6, 468, 30, 0.0) == 100


def test_game_rating_needs_moves_a_rating_and_a_result():
    assert scoring.game_rating(0.0, 300, 30, 0.0) == 100  # never below the lowest rating
    assert scoring.game_rating(84.0, 1000, 5, 1.0) is None
    assert scoring.game_rating(84.0, None, 30, 1.0) is None
    assert scoring.game_rating(None, 1000, 30, 1.0) is None
    assert scoring.game_rating(84.0, 1000, 30, None) is None
